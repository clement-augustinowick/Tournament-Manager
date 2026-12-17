// Tests d'intégration de back/server.js : un vrai serveur est lancé (port libre, base de données EN MÉMOIRE
// et faux jetons d'authentification : jamais de Supabase) et interrogé en HTTP. 

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
    SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY, SUPABASE_URL,
    authAs, defaultConfig, sampleTeams, startServer, userIdFor
} from "./helpers/fixture.js";

let s, id, state;
beforeEach(async () => { s = await startServer(); id = null; state = null; });
afterEach(async () => { await s.stop(); });

// Deux comptes : alice crée les tournois, bob est un simple utilisateur connecté.
// Chemins réels des fichiers du site, lus dans index.html : déplacer les scripts ou le CSS dans un sous-dossier
// ne doit pas casser les tests. Un script est retrouvé par son nom de fichier (ex. "script.js", "tournaments/simpleKO.js").
async function sitePaths() {
    const html = (await s.get("/")).text;
    const isLocal = url => !/^(https?:)?\/\//.test(url);
    const urlOf = path => "/" + path.replace(/^\.?\//, "");

    const scripts = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map(m => m[1]).filter(isLocal).map(urlOf);
    const stylesheets = [...html.matchAll(/<link[^>]+href="([^"]+\.css)"/g)].map(m => m[1]).filter(isLocal).map(urlOf);

    const indexOf = name => scripts.findIndex(url => url === "/" + name || url.endsWith("/" + name));
    const urlFor = name => scripts[indexOf(name)];

    return { scripts, stylesheets, css: stylesheets[0], mainScript: urlFor("script.js"), indexOf, urlFor };
}

const alice = authAs("alice");
const bob = authAs("bob");

// Crée un tournoi (par défaut en tant qu'alice, comme un utilisateur connecté dans le navigateur).
async function setup(nbTeams = 4, config = {}, headers = alice) {
    const r = await s.post("/api/tournament", { teams: sampleTeams(nbTeams), ...defaultConfig, ...config }, headers);
    if (r.json?.success) { id = r.json.id; state = r.json.state; }
    return r;
}

// Se comporte comme le navigateur : envoie l'identifiant du tournoi, et ne remplace l'état que si le serveur accepte.
async function score(round, matchId, score1, score2, headers = alice) {
    const r = await s.post(`/api/matches/${round}/${matchId}/score`, { id, score1, score2 }, headers);
    if (r.json?.success) state = r.json.state;
    return r;
}

const search = (query = "") => s.get(`/api/tournaments${query}`);
const names = r => r.json.tournaments.map(t => t.name);

describe("fichiers statiques", () => {
    it("GET / sert index.html", async () => {
        const r = await s.get("/");
        assert.equal(r.status, 200);
        assert.match(r.headers.get("content-type"), /^text\/html; charset=utf-8/);
        assert.match(r.text, /Mon gestionnaire de tournois/);
    });

    it("GET /index.html donne le même contenu que /", async () => {
        assert.equal((await s.get("/index.html")).text, (await s.get("/")).text);
    });

    it("sert le CSS et le JS avec le bon Content-Type", async () => {
        const paths = await sitePaths();
        assert.ok(paths.css && paths.mainScript, `feuille de style ou script.js introuvable dans index.html : ${JSON.stringify(paths.scripts)}`);
        const css = await s.get(paths.css);
        const js = await s.get(paths.mainScript);
        assert.equal(css.status, 200);
        assert.match(css.headers.get("content-type"), /^text\/css/);
        assert.equal(js.status, 200);
        assert.match(js.headers.get("content-type"), /^text\/javascript/);
    });

    it("ignore la query string", async () => {
        assert.equal((await s.get(`${(await sitePaths()).css}?v=123`)).status, 200);
    });

    it("404 pour un fichier inexistant", async () => {
        const r = await s.get("/nope.html");
        assert.equal(r.status, 404);
    });

    it("n'expose pas le code serveur (/back, /Tournament.js)", async () => {
        assert.equal((await s.get("/Tournament.js")).status, 404);
        assert.equal((await s.get("/server.js")).status, 404);
    });

    it("403 sur une tentative de remontée de dossier (/../back/server.js)", async () => {
        const r = await s.raw("/../back/server.js");
        assert.equal(r.status, 403);
        assert.doesNotMatch(r.text, /createServer/);
    });

    it("403 sur une remontée encodée (%2e%2e)", async () => {
        const r = await s.raw("/%2e%2e/back/server.js");
        assert.equal(r.status, 403);
        assert.doesNotMatch(r.text, /createServer/);
    });

    it("403 sur un dossier frère dont le nom commence par 'public' (3 écritures du chemin)", async () => {
        for (const url of [
            "/../public-evil/secret.txt",
            "/%2e%2e/public-evil/secret.txt",
            "/..%2fpublic-evil/secret.txt"
        ]) {
            const r = await s.raw(url);
            assert.equal(r.status, 403, url);
            assert.notEqual(r.text, "SECRET", url);
        }
    });

    it("les fichiers légitimes de public/ restent servis après le durcissement", async () => {
        const paths = await sitePaths();
        for (const url of ["/", "/index.html", paths.css, paths.mainScript]) {
            assert.equal((await s.raw(url)).status, 200, url);
        }
    });

    it("tous les scripts locaux déclarés dans index.html sont servis (y compris ceux du sous-dossier tournaments/)", async () => {
        const { scripts, urlFor } = await sitePaths();

        for (const expected of ["script.js", "tournaments/roundRobin.js", "tournaments/simpleKO.js"]) {
            assert.ok(urlFor(expected), `index.html devrait charger ${expected} (trouvé : ${scripts.join(", ")})`);
        }
        for (const url of scripts) {
            const r = await s.get(url);
            assert.equal(r.status, 200, url);
            assert.match(r.headers.get("content-type"), /^text\/javascript/, url);
        }
    });

    it("les scripts sont chargés dans l'ordre : le noyau d'abord, les types de tournoi en dernier", async () => {
        const { indexOf } = await sitePaths();

        assert.ok(indexOf("script.js") >= 0, "script.js absent d'index.html");
        for (const dependent of ["auth.js", "creation.js", "search.js", "matchOverlay.js", "tournaments/roundRobin.js", "tournaments/simpleKO.js"]) {
            assert.ok(indexOf(dependent) >= 0, `${dependent} absent d'index.html`);
            assert.ok(indexOf(dependent) > indexOf("script.js"), `${dependent} doit être chargé après script.js`);
        }
        for (const type of ["tournaments/roundRobin.js", "tournaments/simpleKO.js"]) {
            assert.ok(indexOf(type) > indexOf("matchOverlay.js"), `${type} doit être chargé après matchOverlay.js`);
        }
    });

    it("un dossier n'est pas listé (404), et la remontée depuis un sous-dossier reste bloquée (403)", async () => {
        const { urlFor } = await sitePaths();
        const dir = urlFor("tournaments/simpleKO.js").replace(/\/[^/]+$/, ""); // ex. "/script/tournaments"
        assert.ok(dir.endsWith("/tournaments"), dir);

        assert.equal((await s.raw(dir)).status, 404);
        assert.equal((await s.raw(dir + "/")).status, 404);

        // on remonte d'un cran de plus que la profondeur du dossier : on sort de public/
        const depth = dir.split("/").filter(Boolean).length;
        const r = await s.raw(`${dir}/${"../".repeat(depth + 1)}back/server.js`);
        assert.equal(r.status, 403);
        assert.doesNotMatch(r.text, /createServer/);
    });

    it("400 (et pas de crash) pour une URL mal encodée", async () => {
        const { css } = await sitePaths();
        for (const url of ["/%E0%A4%A", "/%", "/%zz", "/%c0%af", `${css}%E0%A4%A`]) {
            const r = await s.raw(url);
            assert.equal(r.status, 400, url);
            assert.ok(s.alive(), `le serveur est mort après ${url} : ${s.stderr().split("\n")[0]}`);
        }
        assert.equal((await s.get("/")).status, 200);
    });

    it("une URL mal encodée dans la query string ne gêne pas (elle est ignorée)", async () => {
        assert.equal((await s.raw(`${(await sitePaths()).css}?x=%E0%A4%A`)).status, 200);
        assert.ok(s.alive());
    });

    it("la page d'accueil reste servie avec une query string (/?v=1)", async () => {
        const r = await s.raw("/?v=1");
        assert.equal(r.status, 200);
        assert.match(r.text, /Mon gestionnaire de tournois/);
    });
});

describe("POST /api/teams", () => {
    it("enregistre les équipes et retourne l'état", async () => {
        const r = await s.post("/api/teams", { teams: sampleTeams(4) });
        assert.equal(r.status, 200);
        assert.equal(r.json.success, true);
        assert.deepEqual(r.json.state.teamsList.map(t => t.name), ["A", "B", "C", "D"]);
    });

    it("400 si moins de 3 équipes", async () => {
        const r = await s.post("/api/teams", { teams: sampleTeams(2) });
        assert.equal(r.status, 400);
        assert.equal(r.json.success, false);
        assert.match(r.json.error, /au moins 3 équipes/);
    });

    it("400 si noms en double", async () => {
        const teams = sampleTeams(3);
        teams[1].name = "A";
        const r = await s.post("/api/teams", { teams });
        assert.equal(r.status, 400);
        assert.match(r.json.error, /uniques/);
    });

    it("400 si le corps est absent", async () => {
        const r = await s.post("/api/teams");
        assert.equal(r.status, 400);
    });

    it("400 (et pas de crash) si le JSON est invalide", async () => {
        const r = await s.request("POST", "/api/teams", "{pas du json");
        assert.equal(r.status, 400);
        assert.equal(r.json.success, false);
        assert.ok(s.alive());
    });
});

describe("POST /api/tournament", () => {
    it("400 si aucune équipe n'a été enregistrée", async () => {
        const r = await s.post("/api/tournament", defaultConfig, alice);
        assert.equal(r.status, 400);
        assert.match(r.json.error, /au moins 3 équipes/);
    });

    it("renvoie l'identifiant (UUID) du tournoi enregistré en base", async () => {
        const r = await setup(4);
        assert.equal(r.status, 200);
        assert.match(r.json.id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
    });

    it("deux tournois créés ont deux identifiants différents", async () => {
        const a = await setup(3);
        const b = await setup(3);
        assert.notEqual(a.json.id, b.json.id);
    });

    it("un tournoi refusé n'est pas enregistré (pas d'id renvoyé, rien dans la recherche)", async () => {
        const r = await setup(4, { nbSetPoint: 0 });
        assert.equal(r.status, 400);
        assert.equal(r.json.id, undefined);
        assert.deepEqual((await search()).json.tournaments, []);
    });

    it("génère les rounds Round Robin", async () => {
        const r = await setup(4);
        assert.equal(r.status, 200);
        assert.equal(r.json.state.matches.length, 3);
        assert.equal(r.json.state.tournamentInfos.tournamentType, "RoundRobin");
    });

    it("400 pour un type non implémenté", async () => {
        const r = await setup(4, { tournamentType: "DoubleKO" });
        assert.equal(r.status, 400);
        assert.match(r.json.error, /n'a pas été implémenté/);
    });

    it("400 pour des paramètres invalides", async () => {
        const r = await setup(4, { nbSetPoint: 0 });
        assert.equal(r.status, 400);
        assert.match(r.json.error, /supérieurs à 0/);
    });

    it("null (champ vide du formulaire) est refusé comme un 0", async () => {
        const r = await setup(4, { nbSetPoint: null });
        assert.equal(r.status, 400);
    });

    it("un paramètre texte non numérique devrait être refusé", async () => {
        const r = await setup(4, { nbSetPoint: "abc" });
        assert.equal(r.status, 400);
    });

    it("400 si l'écart dépasse le nombre de points d'un set (même sans passer par le navigateur)", async () => {
        const r = await setup(4, { nbSetPoint: 3, pointSpread: 5 });
        assert.equal(r.status, 400);
        assert.match(r.json.error, /écart ne peut pas dépasser/);
    });
});

describe("POST /api/ranking", () => {
    it("renvoie le classement trié", async () => {
        await setup(3);
        const r = await s.post("/api/ranking", { id });
        assert.equal(r.status, 200);
        assert.equal(r.json.ranking.length, 3);
    });

    it("reflète les victoires", async () => {
        const { json } = await setup(3);
        const m = json.state.matches[0].matches[0];
        await score(1, m.id, 5, 0);
        const ranking = (await s.post("/api/ranking", { id })).json.ranking;
        assert.equal(ranking[0].name, m.team1.name);
        assert.equal(ranking[0].nbVictory, 1);
    });

    it("renvoie le rang de chaque équipe, les égalités partageant le même rang", async () => {
        const { json } = await setup(3);
        assert.deepEqual((await s.post("/api/ranking", { id })).json.ranking.map(t => t.rank), [1, 1, 1]);

        const m = json.state.matches[0].matches[0];
        await score(1, m.id, 5, 0);
        assert.deepEqual((await s.post("/api/ranking", { id })).json.ranking.map(t => t.rank), [1, 2, 3]);
    });

    it("400 si l'identifiant est absent", async () => {
        const r = await s.post("/api/ranking", {});
        assert.equal(r.status, 400);
    });

    it("400 si l'identifiant est inconnu ou mal formé", async () => {
        for (const bad of ["00000000-0000-4000-8000-000000000000", "pas-un-uuid", 42, null]) {
            const r = await s.post("/api/ranking", { id: bad });
            assert.equal(r.status, 400, String(bad));
            assert.match(r.json.error, /Tournois? introuvable/);
        }
    });

    it("GET /api/state et GET /api/ranking n'existent plus", async () => {
        assert.equal((await s.get("/api/state")).status, 404);
        assert.equal((await s.get("/api/ranking")).status, 404);
    });
});

describe("POST /api/matches/:round/:match/score", () => {
    it("enregistre un set et met à jour les stats", async () => {
        const { json } = await setup(4);
        const m = json.state.matches[0].matches[0];
        const r = await score(1, m.id, 5, 2);
        assert.equal(r.status, 200);
        assert.deepEqual(r.json.state.matches[0].matches[0].set, [{ score1: 5, score2: 2 }]);
        assert.equal(r.json.state.teamsList.find(t => t.teamNumber === m.team1.teamNumber).nbVictory, 1);
    });

    it("renvoie sets gagnés et vainqueur de chaque match, calculés par le serveur", async () => {
        const { json } = await setup(4, { nbGameSet: 2 });
        const m = json.state.matches[0].matches[0];
        assert.deepEqual([m.team1Sets, m.team2Sets, m.winner], [0, 0, ""]);

        let shown = (await score(1, m.id, 5, 0)).json.state.matches[0].matches[0];
        assert.deepEqual([shown.team1Sets, shown.team2Sets, shown.winner], [1, 0, ""]);

        shown = (await score(1, m.id, 5, 1)).json.state.matches[0].matches[0];
        assert.deepEqual([shown.team1Sets, shown.team2Sets, shown.winner], [2, 0, m.team1.name]);
    });

    it("400 + message pour un score invalide ; le même état reste utilisable ensuite", async () => {
        const { json } = await setup(4);
        const m = json.state.matches[0].matches[0];
        const r = await score(1, m.id, 5, 5);
        assert.equal(r.status, 400);
        assert.match(r.json.error, /ne peut pas être nul/);
        assert.equal((await score(1, m.id, 5, 0)).status, 200);
    });

    it("400 pour un round ou un match inexistant", async () => {
        await setup(4);
        assert.match((await score(99, 1, 5, 0)).json.error, /Round introuvable/);
        assert.match((await score(1, 99, 5, 0)).json.error, /Match introuvable/);
    });

    it("400 quand le match est déjà gagné", async () => {
        const { json } = await setup(4);
        const m = json.state.matches[0].matches[0];
        await score(1, m.id, 5, 0);
        const r = await score(1, m.id, 5, 0);
        assert.equal(r.status, 400);
        assert.match(r.json.error, /a déjà remporté le match/);
    });

    it("400 si score1/score2 sont absents", async () => {
        const { json } = await setup(4);
        const m = json.state.matches[0].matches[0];
        const r = await score(1, m.id, undefined, undefined);
        assert.equal(r.status, 400);
    });

    it("400 si l'identifiant du tournoi est absent, mal formé ou inconnu", async () => {
        for (const body of [
            { score1: 5, score2: 0 },
            { id: "pas-un-uuid", score1: 5, score2: 0 },
            { id: "00000000-0000-4000-8000-000000000000", score1: 5, score2: 0 }
        ]) {
            const r = await s.post("/api/matches/1/1/score", body, alice);
            assert.equal(r.status, 400);
            assert.match(r.json.error, /Tournois? introuvable/);
        }
    });

    it("un score refusé ne modifie pas le tournoi enregistré", async () => {
        const { json } = await setup(4);
        const m = json.state.matches[0].matches[0];
        await score(1, m.id, 5, 5); // refusé : set nul
        const stored = (await s.get(`/api/tournaments/${id}`)).json.state;
        assert.deepEqual(stored, json.state);
    });

    it("le score est bien enregistré en base (visible via GET)", async () => {
        const { json } = await setup(4);
        const m = json.state.matches[0].matches[0];
        await score(1, m.id, 5, 2);
        const stored = (await s.get(`/api/tournaments/${id}`)).json.state;
        assert.deepEqual(stored.matches[0].matches[0].set, [{ score1: 5, score2: 2 }]);
    });

    it("renvoie currentRound = round du set enregistré, et il est conservé en base", async () => {
        const { json } = await setup(4);
        const m = json.state.matches[1].matches[0];
        const r = await score(2, m.id, 5, 0);
        assert.equal(r.json.state.currentRound, 2);
        assert.equal((await s.get(`/api/tournaments/${id}`)).json.state.currentRound, 2);
    });

    it("404 si les identifiants ne sont pas numériques", async () => {
        await setup(4);
        const r = await s.post("/api/matches/a/b/score", { id, score1: 5, score2: 0 }, alice);
        assert.equal(r.status, 404);
    });

    it("GET sur cette route n'est pas un enregistrement de score (404 statique)", async () => {
        const r = await s.get("/api/matches/1/1/score", alice);
        assert.equal(r.status, 404);
    });
});

describe("GET /api/tournaments/:id", () => {
    it("reprend un tournoi existant avec son état complet", async () => {
        const { json } = await setup(4, { nbGameSet: 2 });
        const m = json.state.matches[0].matches[0];
        await score(1, m.id, 5, 0);

        const r = await s.get(`/api/tournaments/${id}`);
        assert.equal(r.status, 200);
        assert.equal(r.json.success, true);
        assert.equal(r.json.id, id);
        assert.deepEqual(r.json.state, state);
    });

    it("on peut continuer à jouer après la reprise", async () => {
        const { json } = await setup(4, { nbGameSet: 2 });
        const m = json.state.matches[0].matches[0];
        await score(1, m.id, 5, 0);

        state = (await s.get(`/api/tournaments/${id}`)).json.state;
        assert.equal((await score(1, m.id, 5, 0)).status, 200);
        assert.equal(state.teamsList.find(t => t.teamNumber === m.team1.teamNumber).nbVictory, 1);
    });

    it("400 pour un UUID valide mais inconnu", async () => {
        const r = await s.get("/api/tournaments/00000000-0000-4000-8000-000000000000");
        assert.equal(r.status, 400);
        assert.equal(r.json.success, false);
        assert.match(r.json.error, /Tournois? introuvable/);
    });

    it("404 pour un identifiant qui n'a pas la forme d'un UUID", async () => {
        assert.equal((await s.get("/api/tournaments/abc")).status, 404);
    });

    it("les tournois sont indépendants les uns des autres", async () => {
        const a = await setup(3, { nbGameSet: 1 });
        const idA = a.json.id;
        const m = a.json.state.matches[0].matches[0];
        await score(1, m.id, 5, 0);                 // joue dans le tournoi A

        const b = await setup(3, { nbGameSet: 1 }); // tournoi B, vierge
        const stateB = (await s.get(`/api/tournaments/${b.json.id}`)).json.state;
        const stateA = (await s.get(`/api/tournaments/${idA}`)).json.state;

        assert.equal(stateB.matches[0].matches[0].set.length, 0);
        assert.equal(stateA.matches[0].matches[0].set.length, 1);
    });
});

describe("routage général", () => {
    it("POST sur une route inconnue → 404 JSON", async () => {
        const r = await s.post("/api/inconnue", {});
        assert.equal(r.status, 404);
        assert.deepEqual(r.json, { success: false, error: "Route inconnue." });
    });

    it("PUT / DELETE → 404 JSON", async () => {
        for (const method of ["PUT", "DELETE", "PATCH"]) {
            const r = await s.request(method, "/api/state", {});
            assert.equal(r.status, 404, method);
        }
    });

    it("GET /api/inconnue → 404", async () => {
        assert.equal((await s.get("/api/inconnue")).status, 404);
    });

    it("les réponses JSON sont en application/json; charset=utf-8", async () => {
        const r = await s.post("/api/teams", { teams: sampleTeams(3) });
        assert.match(r.headers.get("content-type"), /^application\/json; charset=utf-8/);
    });

    it("un tournoi complet de bout en bout via l'API", async () => {
        const { json } = await setup(4, { nbGameSet: 2 });
        for (const round of json.state.matches) {
            for (const m of round.matches) {
                const t1Wins = m.team1.teamNumber < m.team2.teamNumber;
                for (let i = 0; i < 2; i++) {
                    const r = await score(round.id, m.id, t1Wins ? 5 : 0, t1Wins ? 0 : 5);
                    assert.equal(r.status, 200);
                }
            }
        }
        const ranking = (await s.post("/api/ranking", { id })).json.ranking;
        assert.deepEqual(ranking.map(t => t.name), ["A", "B", "C", "D"]);
        assert.deepEqual(ranking.map(t => t.nbVictory), [3, 2, 1, 0]);
        assert.deepEqual(ranking.map(t => t.nbSetWon), [6, 4, 2, 0]);
    });

    it("pas de tournoi implicite partagé : un client sans identifiant n'accède à rien", async () => {
        await setup(3);
        const r = await s.post("/api/ranking", {}); // un autre client, sans id
        assert.equal(r.status, 400);
    });
});

/* ================================================================================================ */
/* Authentification et droits                                                                       */
/* ================================================================================================ */

describe("authentification : création d'un tournoi", () => {
    const body = () => ({ teams: sampleTeams(4), ...defaultConfig });

    it("401 sans jeton", async () => {
        const r = await s.post("/api/tournament", body());
        assert.equal(r.status, 401);
        assert.equal(r.json.success, false);
        assert.match(r.json.error, /connecté/);
    });

    it("401 avec un jeton invalide ou un schéma d'autorisation inattendu", async () => {
        for (const headers of [
            { Authorization: "Bearer n-importe-quoi" },
            { Authorization: "Bearer " },
            { Authorization: "Bearer" },
            { Authorization: "Basic dGVzdDp0ZXN0" },
            { Authorization: authAs("alice").Authorization.replace("Bearer ", "") } // jeton sans « Bearer »
        ]) {
            const r = await s.post("/api/tournament", body(), headers);
            assert.equal(r.status, 401, JSON.stringify(headers));
        }
    });

    it("un refus d'authentification n'enregistre rien", async () => {
        await s.post("/api/tournament", body());
        assert.deepEqual((await search()).json.tournaments, []);
    });

    it("l'authentification est vérifiée AVANT le contenu : pas de détail de validation à un anonyme", async () => {
        const r = await s.post("/api/tournament", { teams: [], tournamentType: "Nimporte" });
        assert.equal(r.status, 401);
        assert.doesNotMatch(r.json.error, /équipes|implémenté/);
    });

    it("avec un jeton valide, le tournoi est créé et rattaché à son créateur", async () => {
        const r = await setup(4);
        assert.equal(r.status, 200);
        const record = (await s.get(`/api/tournaments/${r.json.id}`)).json;
        assert.equal(record.administrator, userIdFor("alice"));
    });

    it("deux utilisateurs créent chacun leur tournoi, avec leur propre administrateur", async () => {
        const a = await setup(3, {}, alice);
        const b = await setup(3, {}, bob);
        assert.equal((await s.get(`/api/tournaments/${a.json.id}`)).json.administrator, userIdFor("alice"));
        assert.equal((await s.get(`/api/tournaments/${b.json.id}`)).json.administrator, userIdFor("bob"));
    });

    it("un administrateur fourni dans le corps est ignoré (on ne peut pas créer un tournoi au nom d'un autre)", async () => {
        const r = await setup(3, { administrator: userIdFor("bob") }, alice);
        assert.equal(r.status, 200);
        assert.equal((await s.get(`/api/tournaments/${r.json.id}`)).json.administrator, userIdFor("alice"));
    });
});

describe("authentification et droits : saisie des scores", () => {
    it("401 sans jeton, et le tournoi reste intact", async () => {
        const { json } = await setup(4);
        const m = json.state.matches[0].matches[0];
        const r = await s.post(`/api/matches/1/${m.id}/score`, { id, score1: 5, score2: 0 });
        assert.equal(r.status, 401);
        assert.deepEqual((await s.get(`/api/tournaments/${id}`)).json.state, json.state);
    });

    it("401 avec un jeton invalide", async () => {
        const { json } = await setup(4);
        const m = json.state.matches[0].matches[0];
        const r = await s.post(`/api/matches/1/${m.id}/score`, { id, score1: 5, score2: 0 }, { Authorization: "Bearer faux" });
        assert.equal(r.status, 401);
    });

    it("403 pour un utilisateur connecté qui n'est pas l'administrateur", async () => {
        const { json } = await setup(4);
        const m = json.state.matches[0].matches[0];
        const r = await score(1, m.id, 5, 0, bob);
        assert.equal(r.status, 403);
        assert.equal(r.json.success, false);
        assert.match(r.json.error, /administrateur/);
    });

    it("un score refusé en 403 ne modifie ni le tournoi enregistré ni le classement", async () => {
        const { json } = await setup(4);
        const m = json.state.matches[0].matches[0];
        await score(1, m.id, 5, 0, bob);
        assert.deepEqual((await s.get(`/api/tournaments/${id}`)).json.state, json.state);
        const ranking = (await s.post("/api/ranking", { id })).json.ranking;
        assert.ok(ranking.every(t => t.nbVictory === 0 && t.nbSetWon === 0));
    });

    it("le droit est vérifié AVANT la validation du score (403 même pour un score invalide)", async () => {
        const { json } = await setup(4);
        const m = json.state.matches[0].matches[0];
        assert.equal((await score(1, m.id, 5, 5, bob)).status, 403);
    });

    it("l'administrateur d'un tournoi n'a aucun droit sur celui d'un autre", async () => {
        const a = await setup(3, {}, alice);
        const mA = a.json.state.matches[0].matches[0];
        const idA = a.json.id;
        await setup(3, {}, bob); // tournoi de bob : bob est administrateur de celui-ci seulement

        const r = await s.post(`/api/matches/1/${mA.id}/score`, { id: idA, score1: 5, score2: 0 }, bob);
        assert.equal(r.status, 403);
    });

    it("l'administrateur peut saisir les scores de son tournoi", async () => {
        const { json } = await setup(4);
        const m = json.state.matches[0].matches[0];
        assert.equal((await score(1, m.id, 5, 0, alice)).status, 200);
    });

    it("après un refus 403, l'administrateur peut toujours jouer normalement", async () => {
        const { json } = await setup(4, { nbGameSet: 2 });
        const m = json.state.matches[0].matches[0];
        await score(1, m.id, 5, 0, bob);
        assert.equal((await score(1, m.id, 5, 0, alice)).status, 200);
        assert.equal((await score(1, m.id, 5, 0, alice)).status, 200);
    });
});

describe("lecture publique (sans connexion)", () => {
    it("n'importe qui peut consulter un tournoi, son classement et la liste des tournois", async () => {
        await setup(3);
        assert.equal((await s.get(`/api/tournaments/${id}`)).status, 200);
        assert.equal((await s.post("/api/ranking", { id })).status, 200);
        assert.equal((await search()).status, 200);
    });

    it("la création d'équipes (simple validation, rien n'est enregistré) reste accessible sans jeton", async () => {
        assert.equal((await s.post("/api/teams", { teams: sampleTeams(3) })).status, 200);
    });

    it("un jeton invalide n'empêche pas la lecture publique", async () => {
        await setup(3);
        const r = await s.get(`/api/tournaments/${id}`, { Authorization: "Bearer faux" });
        assert.equal(r.status, 200);
    });
});

/* ================================================================================================ */
/* /api/config                                                                                      */
/* ================================================================================================ */

describe("GET /api/config", () => {
    it("fournit l'URL et la clé PUBLIABLE de Supabase au navigateur", async () => {
        const r = await s.get("/api/config");
        assert.equal(r.status, 200);
        assert.equal(r.json.success, true);
        assert.equal(r.json.supabaseUrl, SUPABASE_URL);
        assert.equal(r.json.supabasePublishableKey, SUPABASE_PUBLISHABLE_KEY);
    });

    it("ne divulgue JAMAIS la clé secrète (ni dans la configuration, ni dans les fichiers servis)", async () => {
        const { css, mainScript } = await sitePaths();
        const responses = [
            await s.get("/api/config"),
            await s.get("/"),
            await s.get(mainScript),
            await s.get(css),
            await s.get("/api/tournaments")
        ];
        for (const r of responses) {
            assert.equal(r.status, 200, "une réponse vide ne prouve rien : le fichier doit être réellement servi");
            assert.ok(!r.text.includes(SUPABASE_SECRET_KEY), "la clé secrète apparaît dans une réponse");
        }
        assert.deepEqual(
            Object.keys((await s.get("/api/config")).json).sort(),
            ["success", "supabasePublishableKey", "supabaseUrl"]
        );
    });

    it("aucun des scripts servis ne contient la clé secrète", async () => {
        const { scripts, urlFor } = await sitePaths();
        assert.ok(urlFor("script.js") && urlFor("tournaments/simpleKO.js"), `scripts trouvés : ${scripts.join(", ")}`);
        for (const url of scripts) {
            const r = await s.get(url);
            assert.equal(r.status, 200, url);
            assert.ok(!r.text.includes(SUPABASE_SECRET_KEY), url);
        }
    });

    it("POST sur /api/config → 404 JSON", async () => {
        const r = await s.post("/api/config", {});
        assert.equal(r.status, 404);
    });
});

/* ================================================================================================ */
/* Recherche de tournois                                                                            */
/* ================================================================================================ */

describe("GET /api/tournaments (recherche)", () => {
    it("liste vide au départ", async () => {
        const r = await search();
        assert.equal(r.status, 200);
        assert.equal(r.json.success, true);
        assert.deepEqual(r.json.tournaments, []);
    });

    it("renvoie uniquement id, name, sport et started_date (jamais l'état ni l'administrateur)", async () => {
        await setup(3, { name: "Open d'été", sport: "Badminton", date: "2026-07-14" });
        const [t] = (await search()).json.tournaments;
        assert.deepEqual(Object.keys(t).sort(), ["id", "name", "sport", "started_date"]);
        assert.equal(t.id, id);
        assert.equal(t.name, "Open d'été");
        assert.equal(t.sport, "Badminton");
        assert.equal(t.started_date, "2026-07-14");
    });

    describe("filtres", () => {
        beforeEach(async () => {
            await setup(3, { name: "Open de Casablanca", sport: "Badminton", date: "2026-05-01" });
            await setup(3, { name: "Coupe du Maroc", sport: "TableTennis", date: "2026-06-15" });
            await setup(3, { name: "Open de Rabat", sport: "TableTennis", date: "2026-06-15" });
            await setup(3, { name: "100% fun_day", sport: "Others", date: "2026-07-01" });
        });

        it("sans filtre : tout, du plus récent au plus ancien", async () => {
            const r = await search();
            assert.deepEqual(names(r), ["100% fun_day", "Open de Rabat", "Coupe du Maroc", "Open de Casablanca"]);
        });

        it("par nom, sans tenir compte de la casse", async () => {
            assert.deepEqual(names(await search("?search=OPEN")).sort(), ["Open de Casablanca", "Open de Rabat"]);
            assert.deepEqual(names(await search("?search=coupe")), ["Coupe du Maroc"]);
        });

        it("le nom est cherché n'importe où dans le titre", async () => {
            assert.deepEqual(names(await search("?search=rabat")), ["Open de Rabat"]);
        });

        it("par sport", async () => {
            assert.deepEqual(names(await search("?sport=Badminton")), ["Open de Casablanca"]);
            assert.equal((await search("?sport=TableTennis")).json.tournaments.length, 2);
        });

        it("« All » ou un sport vide ne filtre pas", async () => {
            assert.equal((await search("?sport=All")).json.tournaments.length, 4);
            assert.equal((await search("?sport=")).json.tournaments.length, 4);
        });

        it("par date exacte", async () => {
            assert.equal((await search("?date=2026-06-15")).json.tournaments.length, 2);
            assert.deepEqual((await search("?date=2026-01-01")).json.tournaments, []);
        });

        it("une date mal formée est ignorée (pas d'erreur)", async () => {
            for (const bad of ["demain", "2026-6-1", "2026-06-15' OR '1'='1", "15/06/2026"]) {
                const r = await search(`?date=${encodeURIComponent(bad)}`);
                assert.equal(r.status, 200, bad);
                assert.equal(r.json.tournaments.length, 4, bad);
            }
        });

        it("les filtres se combinent", async () => {
            assert.deepEqual(names(await search("?search=open&sport=TableTennis&date=2026-06-15")), ["Open de Rabat"]);
            assert.deepEqual((await search("?search=open&sport=Badminton&date=2026-06-15")).json.tournaments, []);
        });

        it("les caractères % et _ sont cherchés littéralement (pas comme des jokers)", async () => {
            assert.deepEqual(names(await search("?search=100%25")), ["100% fun_day"]);
            assert.deepEqual(names(await search("?search=fun_day")), ["100% fun_day"]);
            assert.deepEqual((await search("?search=%25")).json.tournaments.map(t => t.name), ["100% fun_day"]);
            assert.deepEqual((await search("?search=_")).json.tournaments.map(t => t.name), ["100% fun_day"]);
        });

        it("aucun résultat : liste vide, pas une erreur", async () => {
            const r = await search("?search=zzzzzz");
            assert.equal(r.status, 200);
            assert.deepEqual(r.json.tournaments, []);
        });

        it("un texte de recherche fait uniquement d'espaces ne filtre pas", async () => {
            assert.equal((await search("?search=%20%20")).json.tournaments.length, 4);
        });
    });

    it("limite le résultat à 50 tournois", async () => {
        for (let i = 0; i < 52; i++) {
            await s.post("/api/tournament",
                { teams: sampleTeams(3), ...defaultConfig, name: `T${i}`, sport: "Others", date: "2026-01-01" }, alice);
        }
        assert.equal((await search()).json.tournaments.length, 50);
    });
});

/* ================================================================================================ */
/* Métadonnées du tournoi (nom, sport, date) : le serveur ne fait pas confiance au navigateur.       */
/* ================================================================================================ */

describe("métadonnées du tournoi", () => {
    it("le nom, le sport et la date saisis sont conservés", async () => {
        await setup(3, { name: "Mon tournoi", sport: "TableTennis", date: "2026-12-24" });
        const [t] = (await search()).json.tournaments;
        assert.equal(t.name, "Mon tournoi");
        assert.equal(t.sport, "TableTennis");
        assert.equal(t.started_date, "2026-12-24");
    });

    it("un tournoi créé sans sport ni date est accepté (champs facultatifs du formulaire)", async () => {
        const r = await setup(3, { name: "Sans détails", sport: "", date: "" });
        assert.equal(r.status, 200);
    });

    it("sans date (vide, absente ou null), la date du jour est enregistrée", async () => {
        const isoDay = d => d.toISOString().slice(0, 10);
        for (const date of ["", "   ", undefined, null]) {
            const before = isoDay(new Date());
            const r = await setup(3, { name: "Sans date", date });
            const after = isoDay(new Date());
            assert.equal(r.status, 200, String(date));

            const { started_date } = (await search("?search=Sans%20date")).json.tournaments[0];
            assert.ok(started_date === before || started_date === after, `${JSON.stringify(date)} -> ${started_date}`);
            assert.match(started_date, /^\d{4}-\d{2}-\d{2}$/);
            await s.stop(); s = await startServer(); // base vide pour la suite de la boucle
        }
    });

    it("une date renseignée n'est pas remplacée par celle du jour", async () => {
        await setup(3, { name: "Datée", date: "2020-01-31" });
        assert.equal((await search()).json.tournaments[0].started_date, "2020-01-31");
    });

    it("une date invalide devrait être refusée (400)",
        async () => {
            for (const date of ["demain", "2026-13-45", "2026-02-30"]) {
                const r = await setup(3, { name: "X", date });
                assert.equal(r.status, 400, date);
            }
        });

    it("un nom vide devrait être refusé ou remplacé (une carte sans titre est inutilisable dans la recherche)",
        async () => {
            const r = await setup(3, { name: "   " });
            if (r.status === 200) {
                const [t] = (await search()).json.tournaments;
                assert.ok(String(t.name ?? "").trim().length > 0);
            } else {
                assert.equal(r.status, 400);
            }
        });

    it("un nom de plus de 60 caractères devrait être refusé (maxlength seulement côté navigateur)",
        async () => {
            const r = await setup(3, { name: "x".repeat(61) });
            assert.equal(r.status, 400);
        });

    it("un sport hors liste devrait être refusé",
        async () => {
            const r = await setup(3, { name: "X", sport: "Football" });
            assert.equal(r.status, 400);
        });
});


/* ================================================================================================ */
/* Simple KO                                                                                        */
/* ================================================================================================ */

describe("Simple KO via l'API", () => {
    const ko = (extra = {}) => ({ tournamentType: "SimpleKO", ...extra });
    const teamsOf = m => [m.team1?.name ?? null, m.team2?.name ?? null];
    const playableIn = st => st.matches.flatMap(round => round.matches
        .filter(m => m.team1 && m.team2 && !m.bye && !m.winner)
        .map(match => ({ round, match })));

    // Joue le tableau jusqu'au bout (le camp 1 gagne toujours), comme le ferait le navigateur.
    async function playOut(nbGameSet = 1, who = alice) {
        for (let guard = 0; guard < 100; guard++) {
            const next = playableIn(state)[0];
            if (!next) return;
            for (let i = 0; i < nbGameSet; i++) {
                const r = await score(next.round.id, next.match.id, 5, 0, who);
                assert.equal(r.status, 200, r.text);
            }
        }
        assert.fail("le tableau ne se termine pas");
    }

    it("crée un tableau de 4 équipes : deux demi-finales puis la finale", async () => {
        const r = await setup(4, ko());
        assert.equal(r.status, 200, r.text);
        assert.equal(r.json.state.tournamentInfos.tournamentType, "SimpleKO");
        assert.deepEqual(r.json.state.matches.map(round => round.matches.length), [2, 1]);
        assert.deepEqual(r.json.state.matches[0].matches.map(teamsOf), [["A", "D"], ["B", "C"]]);
        assert.deepEqual(teamsOf(r.json.state.matches[1].matches[0]), [null, null]);
    });

    it("5 équipes : 3 tours, 3 exemptions marquées et déjà placées au tour 2", async () => {
        const r = await setup(5, ko());
        const [first, second, third] = r.json.state.matches;
        assert.equal(r.json.state.matches.length, 3);
        assert.deepEqual(first.matches.map(m => m.bye === true), [true, false, true, true]);
        assert.deepEqual(second.matches.map(teamsOf), [["A", null], ["B", "C"]]);
        assert.deepEqual(third.matches.map(teamsOf), [[null, null]]);
    });

    it("les emplacements vides restent null dans la réponse et dans ce qui est enregistré", async () => {
        await setup(4, ko());
        const stored = (await s.get(`/api/tournaments/${id}`)).json.state;
        assert.equal(stored.matches[1].matches[0].team1, null);
        assert.equal(stored.matches[1].matches[0].team2, null);
    });

    it("le vainqueur d'un match passe au tour suivant, dans la réponse et en base", async () => {
        const { json } = await setup(4, ko());
        const m = json.state.matches[0].matches[0];

        const r = await score(1, m.id, 5, 0);
        assert.equal(r.status, 200, r.text);
        assert.deepEqual(teamsOf(r.json.state.matches[1].matches[0]), ["A", null]);
        assert.equal(r.json.state.matches[0].matches[0].winner, "A");

        assert.deepEqual((await s.get(`/api/tournaments/${id}`)).json.state, r.json.state);
    });

    it("le camp 2 peut gagner : c'est lui qui avance", async () => {
        const { json } = await setup(4, ko());
        const m = json.state.matches[0].matches[1]; // B - C
        const r = await score(1, m.id, 0, 5);
        assert.deepEqual(teamsOf(r.json.state.matches[1].matches[0]), [null, "C"]);
    });

    it("avec 2 sets gagnants, le vainqueur n'avance qu'à la fin du match", async () => {
        const { json } = await setup(4, ko({ nbGameSet: 2 }));
        const m = json.state.matches[0].matches[0];

        const first = await score(1, m.id, 5, 0);
        assert.deepEqual(teamsOf(first.json.state.matches[1].matches[0]), [null, null]);

        const second = await score(1, m.id, 5, 0);
        assert.deepEqual(teamsOf(second.json.state.matches[1].matches[0]), ["A", null]);
    });

    it("400 sur un match dont les équipes ne sont pas connues, sans rien modifier", async () => {
        const { json } = await setup(4, ko());
        const final = json.state.matches[1].matches[0];
        const r = await score(2, final.id, 5, 0);
        assert.equal(r.status, 400);
        assert.match(r.json.error, /ne peut pas encore être joué/);
        assert.deepEqual((await s.get(`/api/tournaments/${id}`)).json.state, json.state);
    });

    it("400 sur une exemption, sans rien modifier", async () => {
        const { json } = await setup(3, ko());
        const bye = json.state.matches[0].matches[0];
        assert.equal(bye.bye, true);
        const r = await score(1, bye.id, 5, 0);
        assert.equal(r.status, 400);
        assert.match(r.json.error, /exemptée/);
        assert.deepEqual((await s.get(`/api/tournaments/${id}`)).json.state, json.state);
    });

    it("un match déjà gagné refuse un nouveau set (400)", async () => {
        const { json } = await setup(4, ko());
        const m = json.state.matches[0].matches[0];
        await score(1, m.id, 5, 0);
        const r = await score(1, m.id, 5, 0);
        assert.equal(r.status, 400);
        assert.match(r.json.error, /a déjà remporté le match/);
    });

    it("401 sans connexion et 403 pour un autre utilisateur : le tableau reste intact", async () => {
        const { json } = await setup(4, ko());
        const m = json.state.matches[0].matches[0];
        const body = { id, score1: 5, score2: 0 };

        assert.equal((await s.post(`/api/matches/1/${m.id}/score`, body)).status, 401);
        assert.equal((await score(1, m.id, 5, 0, bob)).status, 403);
        assert.deepEqual((await s.get(`/api/tournaments/${id}`)).json.state, json.state);
    });

    for (const [nbTeams, nbGameSet] of [[3, 1], [4, 1], [5, 1], [6, 2], [7, 1], [8, 2], [9, 1]]) {
        it(`tournoi complet de ${nbTeams} équipes en ${nbGameSet} set(s) gagnant(s) : chaque score est accepté jusqu'à la finale`, async () => {
            await setup(nbTeams, ko({ nbGameSet }));
            await playOut(nbGameSet);

            const stored = (await s.get(`/api/tournaments/${id}`)).json.state;
            assert.deepEqual(stored, state);

            const realMatches = stored.matches.flatMap(round => round.matches).filter(m => !m.bye);
            assert.equal(realMatches.length, nbTeams - 1);
            assert.ok(realMatches.every(m => m.winner));
            assert.equal(stored.matches.at(-1).matches[0].winner, "A"); // A gagne partout : tête de série 1
        });
    }

    it("on peut reprendre un tableau en cours (GET) et continuer à jouer", async () => {
        const { json } = await setup(4, ko());
        await score(1, json.state.matches[0].matches[0].id, 5, 0);

        state = (await s.get(`/api/tournaments/${id}`)).json.state;
        const next = playableIn(state)[0];
        assert.deepEqual(teamsOf(next.match), ["B", "C"]);
        assert.equal((await score(next.round.id, next.match.id, 5, 0)).status, 200);
    });

    it("le classement est disponible (200) avec un rang par équipe", async () => {
        await setup(5, ko());
        const r = await s.post("/api/ranking", { id });
        assert.equal(r.status, 200);
        assert.equal(r.json.ranking.length, 5);
        assert.ok(r.json.ranking.every(t => Number.isInteger(t.rank)));
    });

    it("un tournoi Simple KO apparaît dans la recherche comme les autres", async () => {
        await setup(4, ko({ name: "Coupe KO", sport: "Badminton", date: "2026-08-01" }));
        const [t] = (await search("?search=coupe")).json.tournaments;
        assert.equal(t.name, "Coupe KO");
        assert.equal(t.id, id);
    });

    it("un tournoi Simple KO et un Round Robin coexistent sans se mélanger", async () => {
        const rr = await setup(4, { name: "RR" });
        const rrId = rr.json.id;
        await setup(4, ko({ name: "KO" }));

        const a = (await s.get(`/api/tournaments/${rrId}`)).json.state;
        const b = (await s.get(`/api/tournaments/${id}`)).json.state;
        assert.equal(a.tournamentInfos.tournamentType, "RoundRobin");
        assert.equal(b.tournamentInfos.tournamentType, "SimpleKO");
        assert.equal(a.matches.length, 3);
        assert.equal(b.matches.length, 2);
    });

    it("2 équipes seulement : refusé, comme pour les autres types", async () => {
        const r = await setup(2, ko());
        assert.equal(r.status, 400);
        assert.match(r.json.error, /au moins 3 équipes/);
    });
});
