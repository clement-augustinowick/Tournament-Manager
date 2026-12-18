
import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const FAKE_SUPABASE = `
export function createClient(url, key, options) {
    globalThis.__sb.clientArgs = { url, key, options };
    return {
        from(table) {
            const call = { table, ops: [] };
            globalThis.__sb.calls.push(call);
            const builder = new Proxy({}, {
                get(_, prop) {
                    if (prop === "then") {
                        return (resolve, reject) => Promise.resolve(globalThis.__sb.result).then(resolve, reject);
                    }
                    return (...args) => { call.ops.push([prop, ...args]); return builder; };
                }
            });
            return builder;
        },
        auth: {
            async getUser(token) {
                globalThis.__sb.authCalls.push(token);
                return globalThis.__sb.authResult;
            }
        }
    };
}
`;

let tmp;
let importCount = 0;

before(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), "tournoi-db-"));
    await mkdir(path.join(tmp, "back"));
    await cp(path.join(projectRoot, "back", "db.js"), path.join(tmp, "back", "db.js"));
    await writeFile(path.join(tmp, "package.json"), '{"type":"module"}');

    const pkg = path.join(tmp, "node_modules", "@supabase", "supabase-js");
    await mkdir(pkg, { recursive: true });
    await writeFile(path.join(pkg, "package.json"),
        '{"name":"@supabase/supabase-js","type":"module","exports":"./index.js"}');
    await writeFile(path.join(pkg, "index.js"), FAKE_SUPABASE);
});

after(async () => { await rm(tmp, { recursive: true, force: true }); });

beforeEach(() => {
    globalThis.__sb = { calls: [], authCalls: [], result: { data: null, error: null }, authResult: { data: {}, error: null } };
    process.env.SUPABASE_URL = "https://exemple.supabase.test";
    process.env.SUPABASE_SECRET_KEY = "cle-secrete-de-test";
});

// Charge une instance neuve de db.js (db.js lit l'environnement au moment de l'import).
async function loadDb() {
    const url = pathToFileURL(path.join(tmp, "back", "db.js")).href + `?n=${++importCount}`;
    return import(url);
}

const only = () => {
    assert.equal(globalThis.__sb.calls.length, 1, "exactement une requête attendue");
    return globalThis.__sb.calls[0];
};
const ops = call => call.ops.map(o => o[0]);
const op = (call, name) => call.ops.find(o => o[0] === name);

const ID = "123e4567-e89b-42d3-a456-426614174000";

describe("db.js - démarrage", () => {
    it("crée le client Supabase avec l'URL, la clé secrète et sans session persistante", async () => {
        await loadDb();
        // createClient est appelé à l'import ; on le vérifie via un premier appel
        const db = await loadDb();
        globalThis.__sb.result = { data: [], error: null };
        await db.searchTournaments();
        assert.deepEqual(globalThis.__sb.clientArgs, {
            url: "https://exemple.supabase.test",
            key: "cle-secrete-de-test",
            options: { auth: { persistSession: false } }
        });
    });

    it("refuse de démarrer sans SUPABASE_URL", async () => {
        delete process.env.SUPABASE_URL;
        await assert.rejects(loadDb(), /variables d'environnement Supabase manquantes/i);
    });

    it("refuse de démarrer sans SUPABASE_SECRET_KEY", async () => {
        delete process.env.SUPABASE_SECRET_KEY;
        await assert.rejects(loadDb(), /variables d'environnement Supabase manquantes/i);
    });

    it("refuse de démarrer avec des variables vides", async () => {
        process.env.SUPABASE_URL = "";
        await assert.rejects(loadDb(), /manquantes/);
    });
});

describe("db.js - createTournament()", () => {
    it("insère l'état et les métadonnées dans « tournaments » et renvoie l'identifiant", async () => {
        const db = await loadDb();
        globalThis.__sb.result = { data: { id: ID }, error: null };
        const state = { teamsList: [], matches: [] };

        const id = await db.createTournament(state, {
            name: "Open", sport: "Badminton", started_date: "2026-07-14", administrator: "user-1"
        });

        assert.equal(id, ID);
        const call = only();
        assert.equal(call.table, "tournaments");
        assert.deepEqual(op(call, "insert")[1], {
            state, name: "Open", sport: "Badminton", started_date: "2026-07-14", administrator: "user-1"
        });
        assert.deepEqual(op(call, "select").slice(1), ["id"]);
        assert.ok(ops(call).includes("single"));
    });

    it("transmet l'erreur de Supabase", async () => {
        const db = await loadDb();
        globalThis.__sb.result = { data: null, error: { message: "boom" } };
        await assert.rejects(db.createTournament({}, {}), /boom/);
    });
});

describe("db.js - getTournament()", () => {
    it("refuse un identifiant qui n'est pas un UUID SANS interroger la base", async () => {
        const db = await loadDb();
        for (const bad of ["abc", "", null, undefined, 42, "123e4567-e89b-42d3-a456-42661417400", `${ID}'; DROP TABLE tournaments;--`]) {
            await assert.rejects(db.getTournament(bad), /Tournois introuvable/, String(bad));
        }
        assert.equal(globalThis.__sb.calls.length, 0);
    });

    it("lit uniquement les colonnes nécessaires, filtrées sur l'identifiant", async () => {
        const db = await loadDb();
        globalThis.__sb.result = { data: { state: { a: 1 }, sport: "Others", started_date: "2026-01-01", administrator: "u", name: "Mon tournoi" }, error: null };

        const record = await db.getTournament(ID);

        assert.deepEqual(record, { state: { a: 1 }, sport: "Others", started_date: "2026-01-01", administrator: "u", name: "Mon tournoi" });
        const call = only();
        assert.equal(call.table, "tournaments");
        assert.deepEqual(op(call, "select").slice(1), ["state, sport, started_date, administrator, name"]);
        assert.deepEqual(op(call, "eq").slice(1), ["id", ID]);
    });

    it("accepte un UUID en majuscules", async () => {
        const db = await loadDb();
        globalThis.__sb.result = { data: { state: {} }, error: null };
        await assert.doesNotReject(db.getTournament(ID.toUpperCase()));
    });

    it("« Tournois introuvable. » quand la base ne renvoie rien", async () => {
        const db = await loadDb();
        globalThis.__sb.result = { data: null, error: null };
        await assert.rejects(db.getTournament(ID), /Tournois introuvable\./);
    });

    it("transmet l'erreur de Supabase", async () => {
        const db = await loadDb();
        globalThis.__sb.result = { data: null, error: { message: "connexion perdue" } };
        await assert.rejects(db.getTournament(ID), /connexion perdue/);
    });
});

describe("db.js - saveTournamentState()", () => {
    it("met à jour l'état et la date de modification du bon tournoi", async () => {
        const db = await loadDb();
        const before = Date.now();
        await db.saveTournamentState(ID, { matches: [1] });

        const call = only();
        const payload = op(call, "update")[1];
        assert.deepEqual(payload.state, { matches: [1] });
        assert.match(payload.updated_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
        assert.ok(Date.parse(payload.updated_at) >= before - 1000);
        assert.deepEqual(op(call, "eq").slice(1), ["id", ID]);
    });

    it("ne met à jour QUE la ligne ciblée (un filtre sur l'id est toujours présent)", async () => {
        const db = await loadDb();
        await db.saveTournamentState(ID, {});
        assert.ok(ops(only()).includes("eq"));
    });

    it("transmet l'erreur de Supabase", async () => {
        const db = await loadDb();
        globalThis.__sb.result = { error: { message: "écriture refusée" } };
        await assert.rejects(db.saveTournamentState(ID, {}), /écriture refusée/);
    });
});

describe("db.js - searchTournaments()", () => {
    beforeEach(() => { globalThis.__sb.result = { data: [], error: null }; });

    it("sans filtre : colonnes publiques, tri par date décroissante, 50 résultats maximum", async () => {
        const db = await loadDb();
        await db.searchTournaments();
        const call = only();
        assert.equal(call.table, "tournaments");
        assert.deepEqual(op(call, "select").slice(1), ["id, name, sport, started_date"]);
        assert.deepEqual(op(call, "order").slice(1), ["started_date", { ascending: false }]);
        assert.deepEqual(op(call, "limit").slice(1), [50]);
        assert.ok(!ops(call).includes("ilike") && !ops(call).includes("eq"));
    });

    it("ne demande jamais la colonne « state » ni « administrator »", async () => {
        const db = await loadDb();
        await db.searchTournaments({ search: "x", sport: "Badminton", date: "2026-01-01" });
        const columns = op(only(), "select")[1];
        assert.doesNotMatch(columns, /state|administrator/);
    });

    it("recherche par nom (ilike) avec jokers autour, espaces retirés", async () => {
        const db = await loadDb();
        await db.searchTournaments({ search: "  open  " });
        assert.deepEqual(op(only(), "ilike").slice(1), ["name", "%open%"]);
    });

    it("échappe %, _ et \\ pour qu'ils soient cherchés littéralement", async () => {
        const db = await loadDb();
        await db.searchTournaments({ search: "100%_\\" });
        assert.deepEqual(op(only(), "ilike").slice(1), ["name", "%100\\%\\_\\\\%"]);
    });

    it("une recherche vide ou faite d'espaces n'ajoute pas de filtre", async () => {
        const db = await loadDb();
        await db.searchTournaments({ search: "   " });
        assert.ok(!ops(only()).includes("ilike"));
    });

    it("filtre par sport, sauf « All » ou vide", async () => {
        const db = await loadDb();
        await db.searchTournaments({ sport: "TableTennis" });
        assert.deepEqual(op(globalThis.__sb.calls[0], "eq").slice(1), ["sport", "TableTennis"]);

        for (const sport of ["All", "", undefined]) {
            globalThis.__sb.calls.length = 0;
            await db.searchTournaments({ sport });
            assert.ok(!ops(only()).includes("eq"), String(sport));
        }
    });

    it("filtre par date seulement si elle est au format AAAA-MM-JJ", async () => {
        const db = await loadDb();
        await db.searchTournaments({ date: "2026-06-15" });
        assert.deepEqual(op(globalThis.__sb.calls[0], "eq").slice(1), ["started_date", "2026-06-15"]);

        for (const date of ["demain", "2026-6-15", "15/06/2026", "2026-06-15' OR '1'='1", ""]) {
            globalThis.__sb.calls.length = 0;
            await db.searchTournaments({ date });
            assert.ok(!ops(only()).includes("eq"), date);
        }
    });

    it("combine les filtres", async () => {
        const db = await loadDb();
        await db.searchTournaments({ search: "open", sport: "Badminton", date: "2026-06-15" });
        const call = only();
        assert.equal(ops(call).filter(o => o === "eq").length, 2);
        assert.ok(ops(call).includes("ilike"));
    });

    it("ne renvoie que id, name, sport et started_date, même si la base en renvoie plus", async () => {
        const db = await loadDb();
        globalThis.__sb.result = {
            data: [{ id: "1", name: "A", sport: "Others", started_date: "2026-01-01", state: { secret: 1 }, administrator: "u" }],
            error: null
        };
        assert.deepEqual(await db.searchTournaments(), [{ id: "1", name: "A", sport: "Others", started_date: "2026-01-01" }]);
    });

    it("transmet l'erreur de Supabase", async () => {
        const db = await loadDb();
        globalThis.__sb.result = { data: null, error: { message: "requête invalide" } };
        await assert.rejects(db.searchTournaments(), /requête invalide/);
    });
});

describe("db.js - getUserFromToken()", () => {
    it("sans jeton : null, et Supabase n'est pas appelé", async () => {
        const db = await loadDb();
        for (const token of ["", null, undefined]) {
            assert.equal(await db.getUserFromToken(token), null);
        }
        assert.equal(globalThis.__sb.authCalls.length, 0);
    });

    it("jeton valide : renvoie l'utilisateur", async () => {
        const db = await loadDb();
        globalThis.__sb.authResult = { data: { user: { id: "u1", email: "a@b.fr" } }, error: null };
        assert.deepEqual(await db.getUserFromToken("jeton"), { id: "u1", email: "a@b.fr" });
        assert.deepEqual(globalThis.__sb.authCalls, ["jeton"]);
    });

    it("jeton refusé par Supabase : null (jamais d'exception)", async () => {
        const db = await loadDb();
        globalThis.__sb.authResult = { data: { user: null }, error: { message: "invalid JWT" } };
        assert.equal(await db.getUserFromToken("jeton"), null);
    });

    it("réponse sans utilisateur : null", async () => {
        const db = await loadDb();
        globalThis.__sb.authResult = { data: {}, error: null };
        assert.equal(await db.getUserFromToken("jeton"), null);
        globalThis.__sb.authResult = { data: null, error: null };
        assert.equal(await db.getUserFromToken("jeton"), null);
    });
});
