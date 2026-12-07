
import { spawn } from "node:child_process";
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const helpersDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(helpersDir, "..", "..");

export function sampleTeams(n = 4) {
    return Array.from({ length: n }, (_, i) => ({
        name: String.fromCharCode(65 + i), // A, B, C...
        teamNumber: i + 1
    }));
}

// Faux jeton accepté par memoryDb.getUserFromToken : "test-token:<email>" => utilisateur "user-<email>".
export const tokenFor = email => `test-token:${email}`;
export const userIdFor = email => `user-${email}`;
export const authAs = email => ({ Authorization: `Bearer ${tokenFor(email)}` });

// Valeurs factices des variables d'environnement lues par /api/config.
// La clé SECRÈTE ne doit jamais sortir du serveur : plusieurs tests le vérifient.
export const SUPABASE_URL = "https://projet-test.supabase.test";
export const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_clef_publique_de_test";
export const SUPABASE_SECRET_KEY = "sb_secret_CLEF_SECRETE_DE_TEST";

export const defaultConfig = {
    tournamentType: "RoundRobin",
    nbGame: 1,
    nbGameSet: 1,
    nbSetPoint: 5,
    pointSpread: 2
};

function freePort() {
    return new Promise((resolve, reject) => {
        const srv = net.createServer();
        srv.listen(0, () => {
            const { port } = srv.address();
            srv.close(() => resolve(port));
        });
        srv.on("error", reject);
    });
}

export async function startServer() {
    const tmp = await mkdtemp(path.join(os.tmpdir(), "tournoi-test-"));
    const home = path.join(tmp, "home");
    await mkdir(home, { recursive: true });

    // Même arborescence que le vrai projet (server.js lit ../public).
    await cp(path.join(projectRoot, "back"), path.join(tmp, "back"), { recursive: true });
    await cp(path.join(projectRoot, "public"), path.join(tmp, "public"), { recursive: true });

    // La copie de test utilise une base en mémoire à la place de Supabase (le vrai db.js reste intact).
    await cp(path.join(helpersDir, "memoryDb.js"), path.join(tmp, "back", "db.js"));
    await writeFile(path.join(tmp, "package.json"), '{"type":"module"}');

    // Dossier "frère" de public, pour tester l'échappement de répertoire.
    await mkdir(path.join(tmp, "public-evil"));
    await writeFile(path.join(tmp, "public-evil", "secret.txt"), "SECRET");

    const serverPath = path.join(tmp, "back", "server.js");

    const port = await freePort();
    const child = spawn(process.execPath, [serverPath], {
        env: {
            ...process.env,
            PORT: String(port),
            HOME: home,
            USERPROFILE: home,
            SUPABASE_URL,
            SUPABASE_PUBLISHABLE_KEY,
            SUPABASE_SECRET_KEY,
            VERCEL: ""
        },
        stdio: ["ignore", "pipe", "pipe"]
    });

    let stderr = "";
    let exited = false;
    child.stderr.on("data", d => (stderr += d));
    child.on("exit", () => (exited = true));

    await new Promise((resolve, reject) => {
        child.stdout.on("data", d => {
            if (String(d).includes("localhost")) resolve();
        });
        child.on("exit", c => reject(new Error(`Serveur arrêté (code ${c}) : ${stderr}`)));
        setTimeout(() => reject(new Error("Le serveur n'a pas démarré à temps")), 30000);
    });

    const baseUrl = `http://127.0.0.1:${port}`;

    async function request(method, url, body, headers = {}) {
        const res = await fetch(baseUrl + url, {
            method,
            headers: { "Content-Type": "application/json", ...headers },
            body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body)
        });
        const text = await res.text();
        let json = null;
        try { json = JSON.parse(text); } catch { /* pas du JSON */ }
        return { status: res.status, headers: res.headers, text, json };
    }

    // Requête HTTP brute : le chemin n'est PAS normalisé (fetch réécrit "/../").
    function raw(rawPath) {
        return new Promise(resolve => {
            const req = http.request({ host: "127.0.0.1", port, path: rawPath, method: "GET" }, res => {
                let text = "";
                res.on("data", c => (text += c));
                res.on("end", () => resolve({ status: res.statusCode, text }));
            });
            req.on("error", err => resolve({ status: 0, text: "", error: err.message }));
            req.end();
        });
    }

    return {
        baseUrl,
        home,
        request,
        raw,
        get: (u, h) => request("GET", u, undefined, h),
        post: (u, b, h) => request("POST", u, b ?? {}, h),
        alive: () => !exited,
        stderr: () => stderr,
        async stop() {
            if (!exited) {
                child.kill();
                await new Promise(r => child.on("exit", r));
            }
            await rm(tmp, { recursive: true, force: true });
        }
    };
}
