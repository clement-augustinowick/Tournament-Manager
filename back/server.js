//
// Clément Augustinowick
//

import http from "http";
import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";
import { Tournament } from "./tournament.js";
import { createTournament, getTournament, saveTournamentState, searchTournaments, getUserFromToken } from "./db.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const publicDir = path.join(__dirname, "..", "public");

const tournament = new Tournament();

const mimeTypes = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".svg": "image/svg+xml"
};

async function readBody(req) {
    // Vercel
    if (req.body !== undefined) {
        if (typeof req.body === "string") return req.body ? JSON.parse(req.body) : {};
        return req.body ?? {};
    }

    // local
    let body = "";
    for await (const chunk of req) body += chunk;
    return body ? JSON.parse(body) : {};
}

function sendJson(res, status, data) {
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(data));
}

function httpError(status, message) {
    const error = new Error(message);
    error.status = status;
    return error;
}

async function requireUser(req) {
    const header = req.headers.authorization ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    const user = await getUserFromToken(token);

    if (!user) {
        throw httpError(401, "Vous devez être connecté.");
    }

    return user;
}

async function serveStatic(req, res) {
    let requested;
    try {
        requested = decodeURIComponent(req.url.split("?")[0]);
    } catch {
        res.writeHead(400);
        return res.end("Bad request");
    }

    if (requested === "/") requested = "/index.html";

    const filePath = path.normalize(path.join(publicDir, requested));

    if (!filePath.startsWith(publicDir + path.sep)) {
        res.writeHead(403);
        return res.end("Forbidden");
    }

    try {
        const data = await fs.readFile(filePath);
        const ext = path.extname(filePath);
        
        res.writeHead(200, {
            "Content-Type": mimeTypes[ext] || "application/octet-stream"
        });
        
        res.end(data);
    } catch {
        res.writeHead(404);
        res.end("Not found");
    }
}

const SPORTS = ["", "Badminton", "TableTennis", "VolleyBall", "Others"];
const MAX_NAME_LENGTH = 60;

function isRealDate(value) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!match) return false;

    const [, y, m, d] = match.map(Number);
    const date = new Date(Date.UTC(y, m - 1, d));
    return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

function validateMetadata(body) {
    const name = String(body.name ?? "").trim() || "Mon tournoi";
    if (name.length > MAX_NAME_LENGTH) {
        throw httpError(400, `Le nom du tournoi ne peut pas dépasser ${MAX_NAME_LENGTH} caractères.`);
    }

    const sport = body.sport == null ? "" : String(body.sport);
    if (!SPORTS.includes(sport)) {
        throw httpError(400, "Sport invalide.");
    }

    const rawDate = body.date == null ? "" : String(body.date).trim();
    if (rawDate && !isRealDate(rawDate)) {
        throw httpError(400, "Date invalide (format attendu : AAAA-MM-JJ).");
    }

    return { name, sport, started_date: rawDate || new Date().toISOString().slice(0, 10) };
}

function buildTournament(state) {
    const tournament = new Tournament();
    tournament.loadState(state);
    return tournament;
}

async function handler(req, res) {
    try {
        const url = req.url.split("?")[0];

        if (url === "/api/config" && req.method === "GET") {
            return sendJson(res, 200, {
                success: true,
                supabaseUrl: process.env.SUPABASE_URL,
                supabasePublishableKey: process.env.SUPABASE_PUBLISHABLE_KEY
            });
        }

        if (url === "/api/teams" && req.method === "POST") {
            const body = await readBody(req);
            const tournament = new Tournament();
            tournament.setTeams(body.teams);
            return sendJson(res, 200, { success: true, state: tournament.getState() });
        }

        if (url === "/api/tournament" && req.method === "POST") {
            const user = await requireUser(req);
            const body = await readBody(req);
            const tournament = new Tournament();
            tournament.setTeams(body.teams);
            tournament.configure(body);
            const metadata = validateMetadata(body);
            const state = tournament.getState();
            const id = await createTournament(state, { ...metadata, administrator: user.id });
            return sendJson(res, 200, { success: true, id, state });
        }

        if (url === "/api/tournaments" && req.method === "GET") {
            const params = new URL(req.url, "http://localhost").searchParams;
            const tournaments = await searchTournaments({
                search: params.get("search") ?? "",
                sport: params.get("sport") ?? "",
                date: params.get("date") ?? ""
            });
            return sendJson(res, 200, { success: true, tournaments });
        }

        const getMatch = url.match(/^\/api\/tournaments\/([0-9a-f-]{36})$/i);
        if (getMatch && req.method === "GET") {
            const record = await getTournament(getMatch[1]);
            return sendJson(res, 200, {
                success: true,
                id: getMatch[1],
                state: record.state,
                administrator: record.administrator,
                name: record.name,
                sport: record.sport,
                started_date: record.started_date
            });
        }

        const scoreMatch = url.match(/^\/api\/matches\/(\d+)\/(\d+)\/score$/);
        if (scoreMatch && req.method === "POST") {
            const user = await requireUser(req);
            const [, roundId, matchId] = scoreMatch;
            const body = await readBody(req);

            const record = await getTournament(body.id);
            if (record.administrator !== user.id) {
                throw httpError(403, "Seul l'administrateur du tournoi peut saisir les scores.");
            }

            const tournament = buildTournament(record.state);
            tournament.addSet(roundId, matchId, body.score1, body.score2);
            const state = tournament.getState();
            await saveTournamentState(body.id, state);
            return sendJson(res, 200, { success: true, state });
        }

        if (url === "/api/ranking" && req.method === "POST") {
            const body = await readBody(req);
            const tournament = await getTournament(body.id);
            const tournamentState = buildTournament(tournament.state);
            return sendJson(res, 200, { success: true, ranking: tournamentState.getRanking() });
        }

        // local
        if (req.method === "GET") {
            return await serveStatic(req, res);
        }

        return sendJson(res, 404, { success: false, error: "Route inconnue." });

    } catch (error) {
        console.error(error);
        return sendJson(res, error.status || 400, { success: false, error: error.message });
    }
}

export default handler;

// local
if (!process.env.VERCEL) {
    const port = Number(process.env.PORT) || 3000;

    http.createServer(handler).listen(port, () => {
        console.log(`Gestionnaire de tournois : http://localhost:${port}`);
    });
}
