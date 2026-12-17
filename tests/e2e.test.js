
import assert from "node:assert/strict";
import { after, afterEach, beforeEach, describe, it } from "node:test";
import { authAs, defaultConfig, sampleTeams, startServer } from "./helpers/fixture.js";

let browser = null;
let skipReason = false;
try {
    const { chromium } = await import("playwright");
    browser = await chromium.launch();
} catch (e) {
    skipReason = `Playwright/Chromium indisponible (${String(e.message).split("\n")[0]})`;
}
after(async () => { await browser?.close(); });

const ALICE = "alice@test.fr";
const BOB = "bob@test.fr";
const PASSWORD = "motdepasse";

const FAKE_SUPABASE = `
(() => {
    const KEY = "fake-supabase-session";
    const USERS = { "${ALICE}": "${PASSWORD}", "${BOB}": "${PASSWORD}" };
    const listeners = [];
    const read = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };
    const notify = (event, session) => listeners.forEach(cb => cb(event, session));
    const makeSession = email => ({ access_token: "test-token:" + email, user: { id: "user-" + email, email } });

    window.supabase = {
        createClient() {
            return {
                auth: {
                    async getSession() { return { data: { session: read() }, error: null }; },
                    onAuthStateChange(cb) {
                        listeners.push(cb);
                        return { data: { subscription: { unsubscribe() {} } } };
                    },
                    async signInWithPassword({ email, password }) {
                        if (USERS[email] !== password) {
                            return { data: { session: null }, error: { message: "Invalid login credentials" } };
                        }
                        const session = makeSession(email);
                        localStorage.setItem(KEY, JSON.stringify(session));
                        notify("SIGNED_IN", session);
                        return { data: { session, user: session.user }, error: null };
                    },
                    async signUp({ email, password }) {
                        if (USERS[email]) return { data: { session: null }, error: { message: "User already registered" } };
                        if (password.length < 6) {
                            return { data: { session: null }, error: { message: "Password should be at least 6 characters." } };
                        }
                        // Comme Supabase avec confirmation par email : pas de session tout de suite.
                        return { data: { session: null, user: { email } }, error: null };
                    },
                    async signOut() {
                        localStorage.removeItem(KEY);
                        notify("SIGNED_OUT", null);
                        return { error: null };
                    }
                }
            };
        }
    };
})();
`;

// Contexte de navigateur (≈ un appareil) dont le CDN Supabase est remplacé par le faux client.
// Fuseau UTC fixé : les dates affichées ne dépendent plus de la machine qui lance les tests.
async function newContext(options = {}) {
    const ctx = await browser.newContext({ locale: "fr-FR", timezoneId: "UTC", ...options });
    await ctx.route(/cdn\.jsdelivr\.net/, route =>
        route.fulfill({ status: 200, contentType: "text/javascript", body: FAKE_SUPABASE }));
    return ctx;
}

let server, context, page, dialogs, pageErrors;

beforeEach(async () => {
    if (!browser) return;
    server = await startServer();
    context = await newContext({ viewport: { width: 1400, height: 900 } });
    page = await context.newPage();
    dialogs = [];
    pageErrors = [];
    page.on("dialog", d => { dialogs.push(d.message()); d.dismiss(); });
    page.on("pageerror", e => pageErrors.push(e.message));
    await page.goto(server.baseUrl);
    await authReady(page);
});

afterEach(async () => {
    if (!browser) return;
    await context.close();
    await server.stop();
});

const opts = { skip: skipReason };

async function poll(fn, message = "condition non atteinte", timeout = 10000) {
    const start = Date.now();
    let last;
    while (Date.now() - start < timeout) {
        try { last = await fn(); if (last) return last; } catch { /* réessaye */ }
        await new Promise(r => setTimeout(r, 25));
    }
    assert.fail(message);
}

const text = sel => page.locator(sel).textContent();
const visible = sel => page.locator(sel).isVisible();
const waitText = (sel, expected) =>
    poll(async () => (await text(sel)).trim() === String(expected), `${sel} devrait valoir "${expected}"`);
const waitDialog = () => poll(() => dialogs.length > 0, "aucune alerte affichée");

// La barre du haut est remplie à la fin de l'initialisation de l'authentification (« visiteur » ou email).
const authReady = pg => poll(async () => (await pg.locator("#userBarName").textContent()).trim() !== "",
    "l'authentification ne s'est pas initialisée");

async function submitAuth(email, password) {
    await page.fill("#input_authEmail", email);
    await page.fill("#input_authPassword", password);
    await page.click("#btn_authSubmit");
}

// Se connecte depuis l'écran d'accueil via le bouton « Connexion ».
async function logIn(email = ALICE, password = PASSWORD) {
    await page.click("#btn_log");
    await page.locator("#form_auth").waitFor({ state: "visible" });
    await submitAuth(email, password);
    await waitText("#userBarName", email);
}

async function ensureLoggedIn(email = ALICE) {
    if ((await text("#userBarName")).trim() === "visiteur") await logIn(email);
}

const authMessage = () => text("#authMessage").then(t => t.trim());

async function startNew() {
    await ensureLoggedIn();
    await page.click("#new_tournament");
    await page.locator("#form_addTeams").waitFor({ state: "visible" });
}

async function addTeams(names) {
    for (const name of names) {
        await page.fill("#input_teamName", name);
        await page.click("#btn_addTeam");
    }
}

async function configure({ type = "RoundRobin", nbGameSet = 2, nbSetPoint = 5, pointSpread = 2 } = {}) {
    await page.click("#btn_teamsValidation");
    await page.selectOption("#select_tournamentType", type);
    await page.fill("#input_nbGameSet", String(nbGameSet));
    await page.fill("#input_nbSetPoint", String(nbSetPoint));
    await page.fill("#input_pointSpread", String(pointSpread));
    await page.click("#btn_TournamentTypeValidation");
}

async function playScreen(names = ["A", "B", "C", "D"], config = {}) {
    await startNew();
    await addTeams(names);
    await configure(config);
    await page.locator("#div_PLAY").waitFor({ state: "visible" });
}

async function openMatch(index = 0) {
    const btn = page.locator(".div_round:not(.hidden) .btn_roundMatche").nth(index);
    const label = await btn.textContent();
    await btn.click();
    await page.locator("#overlayInputResult").waitFor({ state: "visible" });
    return label;
}

async function enterSet(s1, s2) {
    await page.fill("#inputTeam1", String(s1));
    await page.fill("#inputTeam2", String(s2));
    await page.click("#btn_validSetResult");
}

const stat = (team, kind) => text(`[id="${team}${kind}"]`);

/* ================================================================================================ */

describe("E2E - écran d'accueil", opts, () => {
    it("affiche uniquement l'écran de création", async () => {
        assert.equal(await visible("#home"), true);
        assert.equal(await visible("#form_addTeams"), false);
        assert.equal(await visible("#form_selectTournamentSpec"), false);
        assert.equal(await visible("#div_PLAY"), false);
    });

    it("Aucune erreur JavaScript au chargement de la page", async () => {
        assert.deepEqual(pageErrors, []);
    });

    it("connecté, « Nouveau tournois » passe directement à l'ajout d'équipes", async () => {
        await logIn();
        await page.click("#new_tournament");
        await page.locator("#form_addTeams").waitFor({ state: "visible" });
        assert.equal(await visible("#home"), false);
        assert.equal(await visible("#form_auth"), false);
    });

    it("l'adresse de la page n'a pas d'identifiant de tournoi tant qu'aucun n'est créé", async () => {
        assert.equal(new URL(page.url()).hash, "");
    });
});

describe("E2E - ajout des équipes", opts, () => {
    beforeEach(async () => { await startNew(); });

    it("propose « équipe1 » par défaut puis incrémente", async () => {
        assert.equal(await page.inputValue("#input_teamName"), "équipe1");
        await page.click("#btn_addTeam");
        assert.equal(await page.inputValue("#input_teamName"), "équipe2");
        await page.click("#btn_addTeam");
        assert.equal(await page.inputValue("#input_teamName"), "équipe3");
    });

    it("affiche les équipes dans l'ordre d'ajout", async () => {
        await addTeams(["Lions", "Tigres"]);
        assert.deepEqual(await page.locator("#list_teamValidation li span").allTextContents(), ["Lions", "Tigres"]);
    });

    it("le bouton de validation n'est actif qu'à partir de 3 équipes", async () => {
        assert.equal(await page.isDisabled("#btn_teamsValidation"), true);
        await addTeams(["A", "B"]);
        assert.equal(await page.isDisabled("#btn_teamsValidation"), true);
        await addTeams(["C"]);
        assert.equal(await page.isDisabled("#btn_teamsValidation"), false);
    });

    it("supprimer une équipe la retire et réévalue le bouton", async () => {
        await addTeams(["A", "B", "C"]);
        await page.locator("#list_teamValidation li").nth(1).locator(".btn_deleteTeam").click();
        assert.deepEqual(await page.locator("#list_teamValidation li span").allTextContents(), ["A", "C"]);
        assert.equal(await page.isDisabled("#btn_teamsValidation"), true);
    });

    it("ignore un nom vide ou composé d'espaces", async () => {
        await addTeams(["", "    "]);
        assert.equal(await page.locator("#list_teamValidation li").count(), 0);
    });

    it("supprime les espaces autour du nom", async () => {
        await addTeams(["  Lions  "]);
        assert.deepEqual(await page.locator("#list_teamValidation li span").allTextContents(), ["Lions"]);
    });

    it("refuse un nom déjà pris avec une alerte, sans l'ajouter", async () => {
        await addTeams(["Lions"]);
        await addTeams(["Lions"]);
        await waitDialog();
        assert.equal(dialogs[0], "Le nom d'équipe 'Lions' a déjà été choisi !");
        assert.equal(await page.locator("#list_teamValidation li").count(), 1);
        assert.equal(await page.inputValue("#input_teamName"), "équipe2");
    });

    it("affiche les noms comme du texte (pas d'injection HTML)", async () => {
        const evil = '<img src=x onerror="window.__xss=1">';
        await addTeams([evil]);
        assert.deepEqual(await page.locator("#list_teamValidation li span").allTextContents(), [evil]);
        assert.equal(await page.evaluate(() => window.__xss), undefined);
        assert.equal(await page.locator("#list_teamValidation img").count(), 0);
    });

    it("« Valider les équipes » envoie les équipes et affiche le formulaire de spécificités", async () => {
        await addTeams(["A", "B", "C"]);
        const req = page.waitForRequest("**/api/teams");
        await page.click("#btn_teamsValidation");
        assert.deepEqual((await req).postDataJSON().teams.map(t => t.name), ["A", "B", "C"]);
        await page.locator("#form_selectTournamentSpec").waitFor({ state: "visible" });
        assert.equal(await visible("#form_addTeams"), false);
    });
});

describe("E2E - choix du type de tournoi", opts, () => {
    beforeEach(async () => {
        await startNew();
        await addTeams(["A", "B", "C"]);
        await page.click("#btn_teamsValidation");
        await page.locator("#form_selectTournamentSpec").waitFor({ state: "visible" });
    });

    const descriptions = {
        RoundRobin: /rencontre toutes les autres/,
        NombreDeParties: /nombre défini de parties/,
        SimpleKO: /élimination directe/,
        DoubleKO: /second tableau/,
        TournoisSuisse: /en fonction des performances/,
        TournoisPoule: /différents groupes/,
        TournoisPouleTableau: /groupes puis placées/
    };

    // it("affiche la description de chaque type de tournoi", async () => {
    //     for (const [type, regex] of Object.entries(descriptions)) {
    //         await page.selectOption("#select_tournamentType", type);
    //         assert.match(await text("#tournamentDescription"), regex, type);
    //     }
    // });

    it("la description initiale correspond au Round Robin", async () => {
        assert.match(await text("#tournamentDescription"), descriptions.RoundRobin);
    });

    // it("le champ « nombre de matchs » n'apparaît que pour NombreDeParties et TournoisSuisse", async () => {
    //     for (const type of Object.keys(descriptions)) {
    //         await page.selectOption("#select_tournamentType", type);
    //         const expected = type === "NombreDeParties" || type === "TournoisSuisse";
    //         assert.equal(await visible("#div_selectNbGame"), expected, type);
    //     }
    // });

    // it("un type non implémenté affiche l'erreur du serveur et reste sur le formulaire", async () => {
    //     await page.selectOption("#select_tournamentType", "SimpleKO");
    //     await page.click("#btn_TournamentTypeValidation");
    //     await waitDialog();
    //     assert.match(dialogs[0], /n'a pas été implémenté/);
    //     assert.equal(await visible("#form_selectTournamentSpec"), true);
    //     assert.equal(await visible("#div_PLAY"), false);
    // });

    it("un nombre de sets à 0 affiche l'erreur du serveur", async () => {
        await page.fill("#input_nbGameSet", "0");
        await page.click("#btn_TournamentTypeValidation");
        await waitDialog();
        assert.match(dialogs[0], /supérieurs à 0/);
        assert.equal(await visible("#div_PLAY"), false);
    });

    it("envoie les valeurs saisies au serveur", async () => {
        await page.fill("#input_nbGameSet", "3");
        await page.fill("#input_nbSetPoint", "21");
        await page.fill("#input_pointSpread", "2");
        const req = page.waitForRequest("**/api/tournament");
        await page.click("#btn_TournamentTypeValidation");
        const body = (await req).postDataJSON();
        assert.equal(body.tournamentType, "RoundRobin");
        assert.equal(body.nbGameSet, 3);
        assert.equal(body.nbSetPoint, 21);
        assert.equal(body.pointSpread, 2);
        assert.deepEqual(body.teams.map(t => t.name), ["A", "B", "C"]);
    });

    it("un champ numérique vide est refusé avec un message d'erreur", async () => {
        await page.fill("#input_nbSetPoint", "");
        await page.click("#btn_TournamentTypeValidation");
        await waitDialog();
        assert.match(dialogs[0], /supérieurs à 0/);
        assert.equal(await visible("#div_PLAY"), false);
    });

    // it("un écart supérieur au nombre de points est refusé par le navigateur, sans appel au serveur", async () => {
    //     const requests = [];
    //     page.on("request", r => { if (r.url().includes("/api/tournament")) requests.push(r); });

    //     await page.fill("#input_nbSetPoint", "3");
    //     await page.fill("#input_pointSpread", "5");
    //     await page.click("#btn_TournamentTypeValidation");
    //     await waitDialog();
    //     await page.waitForTimeout(200);

    //     assert.match(dialogs[0], /supérieur ou égale au nombre de point d'écart/);
    //     assert.equal(requests.length, 0, "aucune requête ne doit partir");
    //     assert.equal(await visible("#form_selectTournamentSpec"), true);
    //     assert.equal(await visible("#div_PLAY"), false);
    // });

    it("un écart égal au nombre de points est accepté (limite)", async () => {
        await page.fill("#input_nbSetPoint", "3");
        await page.fill("#input_pointSpread", "3");
        await page.click("#btn_TournamentTypeValidation");
        await page.locator("#div_PLAY").waitFor({ state: "visible" });
        assert.deepEqual(dialogs, []);
    });

    it("un écart inférieur au nombre de points est accepté", async () => {
        await page.fill("#input_nbSetPoint", "25");
        await page.fill("#input_pointSpread", "2");
        await page.click("#btn_TournamentTypeValidation");
        await page.locator("#div_PLAY").waitFor({ state: "visible" });
        assert.deepEqual(dialogs, []);
    });

    it("après un refus, corriger les valeurs permet de continuer", async () => {
        await page.fill("#input_nbSetPoint", "3");
        await page.fill("#input_pointSpread", "5");
        await page.click("#btn_TournamentTypeValidation");
        await waitDialog();
        await page.fill("#input_pointSpread", "2");
        await page.click("#btn_TournamentTypeValidation");
        await page.locator("#div_PLAY").waitFor({ state: "visible" });
    });
});

describe("E2E - écran de jeu (Round Robin)", opts, () => {
    it("construit le panneau des scores avec une ligne par équipe", async () => {
        await playScreen(["A", "B", "C", "D"]);
        assert.deepEqual(await page.locator("#div_scorePanel .div_panelTeamName").allTextContents(), ["A", "B", "C", "D"]);
        for (const team of ["A", "B", "C", "D"]) {
            assert.equal((await stat(team, "NbVictory")).trim(), "0");
            assert.equal((await stat(team, "NbSetWon")).trim(), "0");
            assert.equal((await stat(team, "GoalAverage")).trim(), "0");
        }
        assert.equal(await visible("#form_selectTournamentSpec"), false);
    });

    // it("n'affiche que le round 1 au départ, avec n/2 matchs (4 équipes)", async () => {
    //     await playScreen(["A", "B", "C", "D"]);
    //     assert.equal(await page.locator(".div_round").count(), 3);
    //     assert.equal(await page.locator(".div_round:not(.hidden)").count(), 1);
    //     assert.equal(await text(".div_round:not(.hidden) h3"), "Round 1");
    //     assert.equal(await page.locator(".div_round:not(.hidden) .btn_roundMatche").count(), 2);
    // });

    // it("tous les matchs sont proposés au format « X VS Y »", async () => {
    //     await playScreen(["A", "B", "C", "D"]);
    //     const labels = await page.locator(".btn_roundMatche").allTextContents();
    //     assert.equal(labels.length, 6);
    //     assert.ok(labels.every(l => /^[A-D] VS [A-D]$/.test(l)));
    // });

    it("la navigation entre rounds avance, recule et s'arrête aux bornes", async () => {
        await playScreen(["A", "B", "C", "D"]);
        const current = () => text(".div_round:not(.hidden) h3");

        await page.click('button:has-text("<")'); // déjà au round 1
        assert.equal(await current(), "Round 1");

        await page.click('.btn_navigation:has-text(">")');
        assert.equal(await current(), "Round 2");
        await page.click('.btn_navigation:has-text(">")');
        assert.equal(await current(), "Round 3");
        await page.click('.btn_navigation:has-text(">")'); // dernier round
        assert.equal(await current(), "Round 3");
        assert.equal(await page.locator(".div_round:not(.hidden)").count(), 1);

        await page.click('.btn_navigation:has-text("<")');
        assert.equal(await current(), "Round 2");
    });

    // it("3 équipes : 3 rounds d'un seul match (une équipe exempte à chaque round)", async () => {
    //     await playScreen(["A", "B", "C"]);
    //     assert.equal(await page.locator(".div_round").count(), 3);
    //     assert.equal(await page.locator(".btn_roundMatche").count(), 3);
    // });
});

describe("E2E - saisie des résultats", opts, () => {
    beforeEach(async () => { await playScreen(["A", "B", "C", "D"], { nbGameSet: 2, nbSetPoint: 5, pointSpread: 2 }); });

    // it("ouvre la fenêtre du match avec le bon titre et « Set 1 : »", async () => {
    //     const label = await openMatch(0);
    //     assert.equal(await text("#overlayMatchTitle"), label);
    //     assert.equal((await text("#p_inputSetResult")).trim(), "Set 1 :");
    //     assert.equal(await text("#p_nbSetTeam1"), "0");
    //     assert.equal(await text("#p_nbSetTeam2"), "0");
    //     assert.equal(await page.locator("#div_overlayContentResult > div").count(), 0);
    // });

    // it("la croix ferme la fenêtre", async () => {
    //     await openMatch(0);
    //     await page.click("#overlayInputResult .btn_closeOverlay");
    //     assert.equal(await visible("#overlayInputResult"), false);
    // });

    // it("un set valide met à jour la fenêtre et le panneau des scores", async () => {
    //     const label = await openMatch(0);
    //     const [team1, team2] = label.split(" VS ");
    //     await enterSet(5, 2);

    //     await waitText("#p_nbSetTeam1", 1);
    //     assert.equal(await text("#p_nbSetTeam2"), "0");
    //     assert.equal((await text("#p_inputSetResult")).trim(), "Set 2 :");
    //     assert.deepEqual(await page.locator("#div_overlayContentResult .div_resultText p").allTextContents(), ["5", "-", "2"]);

    //     await poll(async () => (await stat(team1, "NbSetWon")).trim() === "1", "nbSetWon non mis à jour");
    //     assert.equal((await stat(team2, "NbSetWon")).trim(), "0");
    //     assert.equal((await stat(team1, "NbVictory")).trim(), "0"); // 2 sets gagnants nécessaires
    // });

    // it("remet les champs de saisie à 0 après un set validé", async () => {
    //     await openMatch(0);
    //     await enterSet(5, 2);
    //     await waitText("#p_nbSetTeam1", 1);
    //     assert.equal(await page.inputValue("#inputTeam1"), "0");
    //     assert.equal(await page.inputValue("#inputTeam2"), "0");
    // });

    // it("deux sets gagnés = une victoire dans le panneau", async () => {
    //     const [team1] = (await openMatch(0)).split(" VS ");
    //     await enterSet(5, 0);
    //     await waitText("#p_nbSetTeam1", 1);
    //     await enterSet(5, 1);
    //     await waitText("#p_nbSetTeam1", 2);
    //     await poll(async () => (await stat(team1, "NbVictory")).trim() === "1", "victoire non comptée");
    //     assert.equal((await stat(team1, "NbSetWon")).trim(), "2");
    // });

    // it("un set de plus après la victoire affiche l'alerte du serveur", async () => {
    //     const [team1] = (await openMatch(0)).split(" VS ");
    //     await enterSet(5, 0);
    //     await waitText("#p_nbSetTeam1", 1);
    //     await enterSet(5, 0);
    //     await waitText("#p_nbSetTeam1", 2);
    //     await enterSet(5, 0);
    //     await waitDialog();
    //     assert.equal(dialogs[0], `L'équipe ${team1} a déjà remporté le match.`);
    // });

    // it("égalité, score trop bas ou écart insuffisant : alerte et aucun set enregistré", async () => {
    //     await openMatch(0);
    //     const cases = [[3, 3, /ne peut pas être nul/], [2, 1, /nombre de points requis/], [5, 4, /2 point\(s\) d'écart/]];
    //     for (const [i, [a, b, re]] of cases.entries()) {
    //         await enterSet(a, b);
    //         await poll(() => dialogs.length === i + 1, "alerte attendue");
    //         assert.match(dialogs[i], re);
    //     }
    //     assert.equal(await page.locator("#div_overlayContentResult > div").count(), 0);
    //     assert.equal((await text("#p_inputSetResult")).trim(), "Set 1 :");
    // });

    // it("un champ de score vide est traité comme 0 (0-0 refusé comme set nul)", async () => {
    //     await openMatch(0);
    //     await page.fill("#inputTeam1", "");
    //     await page.click("#btn_validSetResult");
    //     await waitDialog();
    //     assert.match(dialogs[0], /ne peut pas être nul/);
    //     assert.equal(await page.locator("#div_overlayContentResult > div").count(), 0);
    // });

    // it("fermer puis rouvrir le match affiche les sets déjà joués", async () => {
    //     await openMatch(0);
    //     await enterSet(5, 2);
    //     await waitText("#p_nbSetTeam1", 1);
    //     await page.click("#overlayInputResult .btn_closeOverlay");
    //     assert.equal(await page.locator("#div_overlayContentResult > div").count(), 0);

    //     await openMatch(0);
    //     assert.equal(await text("#p_nbSetTeam1"), "1");
    //     assert.equal((await text("#p_inputSetResult")).trim(), "Set 2 :");
    //     assert.deepEqual(await page.locator("#div_overlayContentResult .div_resultText p").allTextContents(), ["5", "-", "2"]);
    // });

    // it("fermer la fenêtre remet les champs de saisie à 0", async () => {
    //     await openMatch(0);
    //     await page.fill("#inputTeam1", "9");
    //     await page.fill("#inputTeam2", "7");
    //     await page.click("#overlayInputResult .btn_closeOverlay");
    //     assert.equal(await page.inputValue("#inputTeam1"), "0");
    //     assert.equal(await page.inputValue("#inputTeam2"), "0");
    // });

    // it("saisir des sets sur plusieurs rounds en naviguant dans les deux sens", async () => {
    //     const next = '.btn_navigation:has-text(">")';
    //     const prev = '.btn_navigation:has-text("<")';
    //     const current = () => text(".div_round:not(.hidden) h3");

    //     await page.click(next);                       // round 2
    //     const [t2] = (await openMatch(0)).split(" VS ");
    //     await enterSet(5, 0);
    //     await waitText("#p_nbSetTeam1", 1);
    //     await page.click("#overlayInputResult .btn_closeOverlay");
    //     assert.equal(await current(), "Round 2");

    //     await page.click(prev);                       // retour au round 1
    //     const [t1] = (await openMatch(0)).split(" VS ");
    //     await enterSet(5, 0);
    //     await waitText("#p_nbSetTeam1", 1);
    //     await page.click("#overlayInputResult .btn_closeOverlay");
    //     assert.equal(await current(), "Round 1");

    //     await page.click(next);
    //     await page.click(next);                       // round 3
    //     await openMatch(0);
    //     await enterSet(5, 0);
    //     await waitText("#p_nbSetTeam1", 1);
    //     await page.click("#overlayInputResult .btn_closeOverlay");

    //     assert.deepEqual(dialogs, [], `alerte inattendue : ${dialogs[0]}`);
    //     assert.equal(await current(), "Round 3");
    //     assert.equal((await stat(t1, "NbSetWon")).trim() >= "1", true);
    //     assert.equal((await stat(t2, "NbSetWon")).trim() >= "1", true);
    // });

    // it("saisir un set sur un round > 1 devrait mettre l'interface à jour", async () => {
    //     await page.click('.btn_navigation:has-text(">")');
    //     const [team1] = (await openMatch(0)).split(" VS ");
    //     await enterSet(5, 0);
    //     await page.waitForTimeout(500);
    //     assert.deepEqual(dialogs, [], `alerte inattendue : ${dialogs[0]}`);
    //     assert.equal(await text("#p_nbSetTeam1"), "1");
    //     assert.equal((await stat(team1, "NbSetWon")).trim(), "1");
    // });

    // it("saisir un 2e set sur un round > 1 devrait fonctionner", async () => {
    //     await page.click('.btn_navigation:has-text(">")');
    //     await openMatch(0);
    //     await enterSet(5, 0);
    //     await waitText("#p_nbSetTeam1", 1);
    //     await enterSet(5, 0);
    //     await page.waitForTimeout(500);
    //     assert.deepEqual(dialogs, [], `alerte inattendue : ${dialogs[0]}`);
    //     assert.equal(await text("#p_nbSetTeam1"), "2");
    // });
});

describe("E2E - classement", opts, () => {
    beforeEach(async () => { await playScreen(["A", "B", "C", "D"], { nbGameSet: 1, nbSetPoint: 5, pointSpread: 2 }); });

    const rows = () => page.locator("#div_rankList .overlayRankContent").evaluateAll(els =>
        els.map(e => { const p = e.querySelectorAll("p"); return [p[0].textContent, p[1].textContent]; })
    );

    it("au départ, toutes les équipes sont ex æquo et classées 1", async () => {
        await page.click("#btn_calculRank");
        await page.locator("#overlayRank").waitFor({ state: "visible" });
        const r = await rows();
        assert.equal(r.length, 4);
        assert.ok(r.every(([rank]) => rank === "1"));
    });

    // it("l'équipe gagnante passe première", async () => {
    //     const [team1] = (await openMatch(0)).split(" VS ");
    //     await enterSet(5, 0);
    //     await waitText("#p_nbSetTeam1", 1);
    //     await page.click("#overlayInputResult .btn_closeOverlay");

    //     await page.click("#btn_calculRank");
    //     await page.locator("#overlayRank").waitFor({ state: "visible" });
    //     const r = await rows();
    //     assert.deepEqual(r[0], ["1", team1]);
    //     assert.equal(r.length, 4);
    //     assert.ok(r.slice(1).every(([rank]) => Number(rank) >= 2));
    // });

    // it("la croix ferme et vide le classement ; il peut être rouvert", async () => {
    //     await page.click("#btn_calculRank");
    //     await page.locator("#overlayRank").waitFor({ state: "visible" });
    //     await page.click("#overlayRank .btn_closeOverlay");
    //     assert.equal(await visible("#overlayRank"), false);
    //     assert.equal(await page.locator("#div_rankList .overlayRankContent").count(), 0);

    //     await page.click("#btn_calculRank");
    //     await page.locator("#overlayRank").waitFor({ state: "visible" });
    //     assert.equal(await page.locator("#div_rankList .overlayRankContent").count(), 4);
    // });
});

describe("E2E - reprise d'un tournoi via l'adresse (#identifiant)", opts, () => {
    const UUID = /^#[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const hash = () => new URL(page.url()).hash;

    // Changer seulement le #hash ne recharge pas la page : on force le rechargement
    // pour que script.js relise l'adresse comme lors d'une vraie visite.
    async function openWithHash(h) {
        await page.goto(`${server.baseUrl}/#${h}`);
        await page.reload();
    }

    it("la création d'un tournoi ajoute son identifiant dans l'adresse", async () => {
        await playScreen(["A", "B", "C", "D"]);
        await poll(() => UUID.test(hash()), "le #uuid devrait apparaître dans l'adresse");
    });

    it("recharger la page reprend le tournoi directement sur l'écran de jeu", async () => {
        await playScreen(["A", "B", "C", "D"]);
        await poll(() => UUID.test(hash()));

        await page.reload();
        await page.locator("#div_PLAY").waitFor({ state: "visible" });
        assert.equal(await visible("#home"), false);
        assert.deepEqual(await page.locator("#div_scorePanel .div_panelTeamName").allTextContents(), ["A", "B", "C", "D"]);
        assert.deepEqual(pageErrors, []);
    });

    // it("les sets déjà joués sont conservés après un rechargement", async () => {
    //     await playScreen(["A", "B", "C", "D"], { nbGameSet: 2 });
    //     const [team1] = (await openMatch(0)).split(" VS ");
    //     await enterSet(5, 0);
    //     await waitText("#p_nbSetTeam1", 1);

    //     await page.reload();
    //     await page.locator("#div_PLAY").waitFor({ state: "visible" });
    //     await poll(async () => (await stat(team1, "NbSetWon")).trim() === "1", "le set aurait dû être conservé");

    //     await openMatch(0);
    //     assert.equal(await text("#p_nbSetTeam1"), "1");
    //     assert.equal((await text("#p_inputSetResult")).trim(), "Set 2 :");
    // });

    // it("on peut continuer à jouer après le rechargement", async () => {
    //     await playScreen(["A", "B", "C", "D"], { nbGameSet: 2 });
    //     const [team1] = (await openMatch(0)).split(" VS ");
    //     await enterSet(5, 0);
    //     await waitText("#p_nbSetTeam1", 1);

    //     await page.reload();
    //     await page.locator("#div_PLAY").waitFor({ state: "visible" });
    //     await openMatch(0);
    //     await enterSet(5, 0);
    //     await poll(async () => (await stat(team1, "NbVictory")).trim() === "1", "victoire non comptée");
    //     assert.deepEqual(dialogs, []);
    // });

    // it("reprend sur le round de la dernière saisie, et la navigation fonctionne ensuite", async () => {
    //     await playScreen(["A", "B", "C", "D"], { nbGameSet: 2 });
    //     await page.click('.btn_navigation:has-text(">")'); // round 2
    //     await openMatch(0);
    //     await enterSet(5, 0);
    //     await waitText("#p_nbSetTeam1", 1);

    //     await page.reload();
    //     await page.locator("#div_PLAY").waitFor({ state: "visible" });
    //     const current = () => text(".div_round:not(.hidden) h3");

    //     assert.equal(await page.locator(".div_round:not(.hidden)").count(), 1);
    //     assert.equal(await current(), "Round 2");
    //     await page.click('.btn_navigation:has-text("<")');
    //     assert.equal(await current(), "Round 1");
    // });

    it("un autre appareil (visiteur non connecté) peut ouvrir le même lien", async () => {
        await playScreen(["A", "B", "C", "D"]);
        await poll(() => UUID.test(hash()));
        const url = page.url();

        const other = await newContext();
        try {
            const page2 = await other.newPage();
            await page2.goto(url);
            await page2.locator("#div_PLAY").waitFor({ state: "visible" });
            assert.deepEqual(await page2.locator("#div_scorePanel .div_panelTeamName").allTextContents(), ["A", "B", "C", "D"]);
        } finally {
            await other.close();
        }
    });

    it("un identifiant inconnu : retour à l'accueil, adresse nettoyée, sans alerte", async () => {
        await openWithHash("00000000-0000-4000-8000-000000000000");
        await poll(() => hash() === "", "le hash invalide devrait être retiré de l'adresse");
        assert.equal(await visible("#home"), true);
        assert.equal(await visible("#div_PLAY"), false);
        assert.deepEqual(dialogs, []);
    });

    it("un hash qui n'est pas un identifiant : retour à l'accueil sans erreur", async () => {
        await openWithHash("nimporte-quoi");
        await poll(() => hash() === "", "le hash invalide devrait être retiré de l'adresse");
        assert.equal(await visible("#home"), true);
        assert.deepEqual(pageErrors, []);
    });

    it("sans hash, la page d'accueil s'affiche normalement", async () => {
        await page.goto(server.baseUrl);
        assert.equal(await visible("#home"), true);
        assert.equal(await visible("#div_PLAY"), false);
    });
});

/* ================================================================================================ */
/* Authentification                                                                                 */
/* ================================================================================================ */

describe("E2E - barre utilisateur et connexion", opts, () => {
    it("un visiteur voit « visiteur » et le bouton « Connexion »", async () => {
        assert.equal((await text("#userBarName")).trim(), "visiteur");
        assert.equal((await text("#btn_log")).trim(), "Connexion");
    });

    it("le bouton « Retour » est caché sur l'accueil", async () => {
        assert.equal(await visible("#btn_comeBack"), false);
    });

    it("« Connexion » ouvre le formulaire, « Retour » revient à l'accueil", async () => {
        await page.click("#btn_log");
        await page.locator("#form_auth").waitFor({ state: "visible" });
        assert.equal(await visible("#home"), false);
        assert.equal(await visible("#btn_comeBack"), true);
        assert.equal((await text("#authTitle")).trim(), "Connexion");

        await page.click("#btn_comeBack");
        assert.equal(await visible("#home"), true);
        assert.equal(await visible("#form_auth"), false);
    });

    it("« Nouveau tournois » sans être connecté demande d'abord de se connecter", async () => {
        await page.click("#new_tournament");
        await page.locator("#form_auth").waitFor({ state: "visible" });
        assert.equal(await visible("#form_addTeams"), false);
    });

    it("après la connexion demandée par « Nouveau tournois », on arrive directement à l'ajout d'équipes", async () => {
        await page.click("#new_tournament");
        await page.locator("#form_auth").waitFor({ state: "visible" });
        await submitAuth(ALICE, PASSWORD);
        await page.locator("#form_addTeams").waitFor({ state: "visible" });
        assert.equal(await visible("#form_auth"), false);
        assert.equal((await text("#userBarName")).trim(), ALICE);
        assert.equal((await text("#btn_log")).trim(), "Déconnexion");
    });

    it("la touche Entrée valide le formulaire de connexion", async () => {
        await page.click("#btn_log");
        await page.fill("#input_authEmail", ALICE);
        await page.fill("#input_authPassword", PASSWORD);
        await page.press("#input_authPassword", "Enter");
        await waitText("#userBarName", ALICE);
        assert.equal(await visible("#home"), true);
    });

    it("le mot de passe est vidé après une connexion réussie", async () => {
        await logIn();
        await page.click("#btn_log");
        await waitText("#userBarName", "visiteur");
        await page.click("#btn_log");
        assert.equal(await page.inputValue("#input_authPassword"), "");
    });

    it("mauvais mot de passe : message en français, on reste sur le formulaire, sans alerte", async () => {
        await page.click("#btn_log");
        await submitAuth(ALICE, "faux-mot-de-passe");
        await poll(async () => (await authMessage()) !== "", "message d'erreur attendu");
        assert.equal(await authMessage(), "Email ou mot de passe incorrect.");
        assert.equal(await visible("#form_auth"), true);
        assert.equal((await text("#userBarName")).trim(), "visiteur");
        assert.deepEqual(dialogs, []);
    });

    it("email ou mot de passe vide : « Email et mot de passe requis. »", async () => {
        await page.click("#btn_log");
        await page.click("#btn_authSubmit");
        assert.equal(await authMessage(), "Email et mot de passe requis.");
        await page.fill("#input_authEmail", ALICE);
        await page.click("#btn_authSubmit");
        assert.equal(await authMessage(), "Email et mot de passe requis.");
    });

    it("le bouton de validation est réactivé après un échec", async () => {
        await page.click("#btn_log");
        await submitAuth(ALICE, "faux");
        await poll(async () => (await authMessage()) !== "");
        assert.equal(await page.isDisabled("#btn_authSubmit"), false);
    });

    it("bascule entre connexion et création de compte", async () => {
        await page.click("#btn_log");
        await page.click("#btn_authSwitch");
        assert.equal((await text("#authTitle")).trim(), "Création de compte");
        assert.equal((await text("#btn_authSubmit")).trim(), "Créer mon compte");
        assert.match(await text("#btn_authSwitch"), /Déjà un compte/);

        await page.click("#btn_authSwitch");
        assert.equal((await text("#authTitle")).trim(), "Connexion");
        assert.equal((await text("#btn_authSubmit")).trim(), "Se connecter");
    });

    it("changer de mode efface le message d'erreur", async () => {
        await page.click("#btn_log");
        await page.click("#btn_authSubmit");
        assert.notEqual(await authMessage(), "");
        await page.click("#btn_authSwitch");
        assert.equal(await authMessage(), "");
    });

    it("création de compte : demande de confirmer l'email puis retour au mode connexion", async () => {
        await page.click("#btn_log");
        await page.click("#btn_authSwitch");
        await submitAuth("nouveau@test.fr", PASSWORD);
        await poll(async () => (await authMessage()) !== "", "message attendu");
        assert.match(await authMessage(), /Compte créé/);
        assert.equal((await text("#authTitle")).trim(), "Connexion");
        assert.equal((await text("#userBarName")).trim(), "visiteur");
    });

    it("création de compte : email déjà utilisé et mot de passe trop court", async () => {
        await page.click("#btn_log");
        await page.click("#btn_authSwitch");

        await submitAuth(ALICE, PASSWORD);
        await poll(async () => (await authMessage()) !== "");
        assert.equal(await authMessage(), "Un compte existe déjà avec cet email.");

        await page.fill("#input_authEmail", "court@test.fr");
        await page.fill("#input_authPassword", "123");
        await page.click("#btn_authSubmit");
        await poll(async () => (await authMessage()) === "Le mot de passe doit faire au moins 6 caractères.",
            "message mot de passe trop court");
    });

    it("la session survit à un rechargement de la page", async () => {
        await logIn();
        await page.reload();
        await authReady(page);
        assert.equal((await text("#userBarName")).trim(), ALICE);
        assert.equal((await text("#btn_log")).trim(), "Déconnexion");
    });

    it("l'email affiché est du texte (pas d'injection HTML)", async () => {
        await logIn();
        assert.equal(await page.locator("#userBar img").count(), 0);
    });

    it("« Déconnexion » repasse en visiteur", async () => {
        await logIn();
        await page.click("#btn_log");
        await waitText("#userBarName", "visiteur");
        assert.equal((await text("#btn_log")).trim(), "Connexion");
    });

    it("se déconnecter pendant la création d'un tournoi ramène à l'accueil et vide le brouillon", async () => {
        await startNew();
        await addTeams(["A", "B", "C"]);
        await page.click("#btn_log");
        await waitText("#userBarName", "visiteur");
        await page.locator("#home").waitFor({ state: "visible" });
        assert.equal(await visible("#form_addTeams"), false);

        await logIn();
        await page.click("#new_tournament");
        await page.locator("#form_addTeams").waitFor({ state: "visible" });
        assert.equal(await page.locator("#list_teamValidation li").count(), 0);
        assert.equal(await page.inputValue("#input_teamName"), "équipe1");
    });

    it("aucune erreur JavaScript pendant tout le parcours de connexion", async () => {
        await logIn();
        await page.click("#btn_log");
        await waitText("#userBarName", "visiteur");
        assert.deepEqual(pageErrors, []);
    });
});

describe("E2E - bouton « Retour »", opts, () => {
    it("depuis l'ajout d'équipes : retour à l'accueil et brouillon effacé", async () => {
        await startNew();
        await addTeams(["A", "B", "C"]);
        await page.click("#btn_comeBack");
        assert.equal(await visible("#home"), true);
        assert.equal(await visible("#btn_comeBack"), false);

        await page.click("#new_tournament");
        await page.locator("#form_addTeams").waitFor({ state: "visible" });
        assert.equal(await page.locator("#list_teamValidation li").count(), 0);
        assert.equal(await page.inputValue("#input_teamName"), "équipe1");
        assert.equal(await page.isDisabled("#btn_teamsValidation"), true);
    });

    it("depuis le formulaire de spécificités : retour à l'ajout d'équipes", async () => {
        await startNew();
        await addTeams(["A", "B", "C"]);
        await page.click("#btn_teamsValidation");
        await page.locator("#form_selectTournamentSpec").waitFor({ state: "visible" });
        await page.click("#btn_comeBack");
        await page.locator("#form_addTeams").waitFor({ state: "visible" });
    });

    it("depuis la partie : retour à l'accueil, adresse nettoyée, aucune alerte", async () => {
        await playScreen(["A", "B", "C", "D"]);
        await poll(() => new URL(page.url()).hash !== "", "hash attendu");
        await page.click("#btn_comeBack");
        await page.locator("#home").waitFor({ state: "visible" });
        assert.equal(new URL(page.url()).hash, "");
        assert.equal(await visible("#div_PLAY"), false);
        assert.deepEqual(dialogs, []);
        assert.deepEqual(pageErrors, []);
    });

    // it("après être revenu, on peut créer un autre tournoi (état propre)", async () => {
    //     await playScreen(["A", "B", "C", "D"]);
    //     await page.click("#btn_comeBack");
    //     await page.locator("#home").waitFor({ state: "visible" });

    //     await playScreen(["X", "Y", "Z"]);
    //     assert.deepEqual(await page.locator("#div_scorePanel .div_panelTeamName").allTextContents(), ["X", "Y", "Z"]);
    //     assert.equal(await page.locator(".btn_roundMatche").count(), 3);
    // });
});

/* ================================================================================================ */
/* Administrateur et visiteurs                                                                      */
/* ================================================================================================ */

describe("E2E - droits : administrateur ou visiteur", opts, () => {
    const hash = () => new URL(page.url()).hash.slice(1);

    // Crée un tournoi en tant qu'alice directement par l'API (rapide) et renvoie son id.
    async function createViaApi(config = {}, who = ALICE) {
        const r = await server.post("/api/tournament",
            { teams: sampleTeams(4), ...defaultConfig, nbGameSet: 2, name: "Tournoi API", sport: "Badminton", date: "2026-07-14", ...config },
            authAs(who));
        assert.equal(r.status, 200, r.text);
        return r;
    }

    async function playViaApi(id, roundId, matchId, s1, s2, who = ALICE) {
        const r = await server.post(`/api/matches/${roundId}/${matchId}/score`, { id, score1: s1, score2: s2 }, authAs(who));
        assert.equal(r.status, 200, r.text);
    }

    // it("le créateur voit la saisie des scores", async () => {
    //     await playScreen(["A", "B", "C", "D"]);
    //     await openMatch(0);
    //     assert.equal(await visible("#div_inputResult"), true);
    //     assert.equal(await page.isDisabled("#btn_validSetResult"), false);
    // });

    // it("un visiteur non connecté consulte le tournoi mais ne voit aucune saisie", async () => {
    //     const { json } = await createViaApi();
    //     await page.goto(`${server.baseUrl}/#${json.id}`);
    //     await page.reload();
    //     await page.locator("#div_PLAY").waitFor({ state: "visible" });

    //     assert.deepEqual(await page.locator("#div_scorePanel .div_panelTeamName").allTextContents(), ["A", "B", "C", "D"]);
    //     await openMatch(0);
    //     assert.equal(await visible("#div_inputResult"), false);
    //     assert.equal(await page.isDisabled("#btn_validSetResult"), true);
    // });

    // it("le visiteur voit les sets déjà joués et le panneau des scores à jour", async () => {
    //     const { json } = await createViaApi();
    //     const m = json.state.matches[0].matches[0];
    //     await playViaApi(json.id, 1, m.id, 5, 2);

    //     await page.goto(`${server.baseUrl}/#${json.id}`);
    //     await page.reload();
    //     await page.locator("#div_PLAY").waitFor({ state: "visible" });

    //     await poll(async () => (await stat(m.team1.name, "NbSetWon")).trim() === "1", "panneau non à jour");
    //     await openMatch(0);
    //     assert.equal(await text("#p_nbSetTeam1"), "1");
    //     assert.deepEqual(await page.locator("#div_overlayContentResult .div_resultText p").allTextContents(), ["5", "-", "2"]);
    // });

    // it("le classement est consultable par un visiteur", async () => {
    //     const { json } = await createViaApi({ nbGameSet: 1 });
    //     const m = json.state.matches[0].matches[0];
    //     await playViaApi(json.id, 1, m.id, 5, 0);

    //     await page.goto(`${server.baseUrl}/#${json.id}`);
    //     await page.reload();
    //     await page.locator("#div_PLAY").waitFor({ state: "visible" });
    //     await page.click("#btn_calculRank");
    //     await page.locator("#overlayRank").waitFor({ state: "visible" });
    //     const first = await page.locator("#div_rankList .overlayRankContent").first().evaluate(e => e.querySelectorAll("p")[1].textContent);
    //     assert.equal(first, m.team1.name);
    // });

    // it("un autre utilisateur connecté (bob) n'est pas administrateur du tournoi d'alice", async () => {
    //     const { json } = await createViaApi();
    //     await logIn(BOB);
    //     await page.goto(`${server.baseUrl}/#${json.id}`);
    //     await page.reload();
    //     await authReady(page);
    //     await page.locator("#div_PLAY").waitFor({ state: "visible" });
    //     await openMatch(0);
    //     assert.equal((await text("#userBarName")).trim(), BOB);
    //     assert.equal(await visible("#div_inputResult"), false);
    // });

    // it("alice retrouve la saisie en rouvrant son propre tournoi par le lien", async () => {
    //     const { json } = await createViaApi();
    //     await logIn(ALICE);
    //     await page.goto(`${server.baseUrl}/#${json.id}`);
    //     await page.reload();
    //     await authReady(page);
    //     await page.locator("#div_PLAY").waitFor({ state: "visible" });
    //     await openMatch(0);
    //     assert.equal(await visible("#div_inputResult"), true);
    // });

    // it("se déconnecter pendant la partie retire la saisie, se reconnecter la redonne", async () => {
    //     await playScreen(["A", "B", "C", "D"]);
    //     const id = hash();

    //     await page.click("#btn_log"); // déconnexion
    //     await waitText("#userBarName", "visiteur");
    //     await page.locator("#div_PLAY").waitFor({ state: "visible" });
    //     assert.equal(hash(), id, "on reste sur le même tournoi");
    //     await openMatch(0);
    //     await poll(async () => !(await visible("#div_inputResult")), "la saisie devrait disparaître");
    //     await page.click("#overlayInputResult .btn_closeOverlay");

    //     await logIn(ALICE);
    //     await page.locator("#div_PLAY").waitFor({ state: "visible" });
    //     await openMatch(0);
    //     await poll(() => visible("#div_inputResult"), "la saisie devrait revenir");
    // });

    // it("un visiteur qui force le bouton de validation n'envoie rien au serveur", async () => {
    //     const { json } = await createViaApi();
    //     await page.goto(`${server.baseUrl}/#${json.id}`);
    //     await page.reload();
    //     await page.locator("#div_PLAY").waitFor({ state: "visible" });
    //     await openMatch(0);

    //     const requests = [];
    //     page.on("request", r => { if (r.url().includes("/score")) requests.push(r.url()); });
    //     await page.evaluate(() => ValidInputSetResult());
    //     await page.waitForTimeout(300);

    //     assert.deepEqual(requests, []);
    //     assert.deepEqual(dialogs, []);
    // });

    // it("si la session expire, la saisie est refusée avec le message du serveur", async () => {
    //     await playScreen(["A", "B", "C", "D"]);
    //     await openMatch(0);
    //     // Supprime la session derrière le dos de l'application : le navigateur n'enverra plus de jeton.
    //     await page.evaluate(() => localStorage.removeItem("fake-supabase-session"));
    //     await enterSet(5, 0);
    //     await waitDialog();
    //     assert.match(dialogs[0], /connecté/);
    // });

    it("le tournoi créé par alice a bien alice comme administrateur côté serveur", async () => {
        await playScreen(["A", "B", "C", "D"]);
        const record = (await server.get(`/api/tournaments/${hash()}`)).json;
        assert.equal(record.administrator, `user-${ALICE}`);
    });
});

/* ================================================================================================ */
/* Recherche de tournois                                                                            */
/* ================================================================================================ */

describe("E2E - recherche de tournois", opts, () => {
    const cards = () => page.locator("#card_container .btn_tournamentCard");
    const cardNames = () => page.locator("#card_container .btn_tournamentCard strong").allTextContents();
    const waitCards = n => poll(async () => (await cards().count()) === n, `${n} carte(s) attendue(s)`);

    const create = (name, sport, date) => server.post("/api/tournament",
        { teams: sampleTeams(3), ...defaultConfig, name, sport, date }, authAs(ALICE));

    async function openSearch() {
        await page.click("#follow_tournament");
        await page.locator("#tournament_research").waitFor({ state: "visible" });
    }

    describe("avec plusieurs tournois", () => {
        beforeEach(async () => {
            await create("Open de Casablanca", "Badminton", "2026-05-01");
            await create("Coupe du Maroc", "TableTennis", "2026-06-15");
            await create("Open de Rabat", "TableTennis", "2026-06-15");
            await create("Tournoi libre", "Others", "2026-07-01");
        });

        it("la recherche est accessible sans être connecté et liste tous les tournois", async () => {
            await openSearch();
            await waitCards(4);
            assert.equal((await text("#userBarName")).trim(), "visiteur");
            assert.equal(await visible("#form_auth"), false);
        });

        it("chaque carte affiche le nom, le sport et la date", async () => {
            await openSearch();
            await waitCards(4);
            const card = cards().filter({ hasText: "Open de Casablanca" });
            assert.match(await card.textContent(), /Badminton/);
            assert.match(await card.textContent(), /01\/05\/2026/);
            assert.match(await cards().filter({ hasText: "Coupe du Maroc" }).textContent(), /Tennis de table/);
            assert.match(await cards().filter({ hasText: "Tournoi libre" }).textContent(), /Sport non défini/);
        });

        it("les tournois sont triés du plus récent au plus ancien", async () => {
            await openSearch();
            await waitCards(4);
            assert.equal((await cardNames())[0], "Tournoi libre");
            assert.equal((await cardNames()).at(-1), "Open de Casablanca");
        });

        it("recherche par nom avec le bouton « Rechercher »", async () => {
            await openSearch();
            await waitCards(4);
            await page.fill("#search_input", "open");
            await page.click("#searchBtn");
            await waitCards(2);
            assert.deepEqual((await cardNames()).sort(), ["Open de Casablanca", "Open de Rabat"]);
        });

        it("recherche par nom avec la touche Entrée, sans tenir compte de la casse", async () => {
            await openSearch();
            await waitCards(4);
            await page.fill("#search_input", "COUPE");
            await page.press("#search_input", "Enter");
            await waitCards(1);
            assert.deepEqual(await cardNames(), ["Coupe du Maroc"]);
        });

        it("vider le champ de recherche réaffiche tous les tournois", async () => {
            await openSearch();
            await waitCards(4);
            await page.fill("#search_input", "rabat");
            await page.press("#search_input", "Enter");
            await waitCards(1);
            await page.fill("#search_input", "");
            await waitCards(4);
        });

        it("filtre par sport", async () => {
            await openSearch();
            await waitCards(4);
            await page.selectOption("#select_sportName", "TableTennis");
            await waitCards(2);
            await page.selectOption("#select_sportName", "Badminton");
            await waitCards(1);
            assert.deepEqual(await cardNames(), ["Open de Casablanca"]);
        });

        it("filtre par date", async () => {
            await openSearch();
            await waitCards(4);
            await page.fill("#input_date", "2026-06-15");
            await waitCards(2);
        });

        it("les filtres se combinent, et « Supprimer les filtres » remet tout à zéro", async () => {
            await openSearch();
            await waitCards(4);
            await page.fill("#search_input", "open");
            await page.selectOption("#select_sportName", "TableTennis");
            await page.fill("#input_date", "2026-06-15");
            await waitCards(1);
            assert.deepEqual(await cardNames(), ["Open de Rabat"]);

            await page.click("#resetFilter");
            await waitCards(4);
            assert.equal(await page.inputValue("#search_input"), "");
            assert.equal(await page.inputValue("#select_sportName"), "All");
            assert.equal(await page.inputValue("#input_date"), "");
        });

        it("aucun résultat : « Aucun tournoi trouvé. »", async () => {
            await openSearch();
            await waitCards(4);
            await page.fill("#search_input", "introuvable");
            await page.press("#search_input", "Enter");
            await poll(async () => /Aucun tournoi trouvé\./.test(await text("#card_container")), "message attendu");
            assert.equal(await cards().count(), 0);
        });

        // it("cliquer sur une carte ouvre le tournoi en lecture seule, avec son identifiant dans l'adresse", async () => {
        //     await openSearch();
        //     await waitCards(4);
        //     await cards().filter({ hasText: "Open de Rabat" }).click();
        //     await page.locator("#div_PLAY").waitFor({ state: "visible" });

        //     assert.match(new URL(page.url()).hash, /^#[0-9a-f-]{36}$/i);
        //     assert.deepEqual(await page.locator("#div_scorePanel .div_panelTeamName").allTextContents(), ["A", "B", "C"]);
        //     await openMatch(0);
        //     assert.equal(await visible("#div_inputResult"), false);
        // });

        it("« Retour » depuis un tournoi ramène à la recherche et retire l'identifiant de l'adresse", async () => {
            await openSearch();
            await waitCards(4);
            await cards().first().click();
            await page.locator("#div_PLAY").waitFor({ state: "visible" });

            await page.click("#btn_comeBack");
            await page.locator("#tournament_research").waitFor({ state: "visible" });
            assert.equal(new URL(page.url()).hash, "");
            assert.equal(await visible("#div_PLAY"), false);
        });

        it("recharger la page de recherche reste sur la recherche et réaffiche les résultats", async () => {
            await openSearch();
            await waitCards(4);
            await page.reload();
            await authReady(page);
            await page.locator("#tournament_research").waitFor({ state: "visible" });
            await waitCards(4);
        });

        it("aucune erreur JavaScript ni alerte pendant la recherche", async () => {
            await openSearch();
            await waitCards(4);
            await page.fill("#search_input", "o");
            await page.press("#search_input", "Enter");
            await page.selectOption("#select_sportName", "Others");
            await page.click("#resetFilter");
            await waitCards(4);
            assert.deepEqual(pageErrors, []);
            assert.deepEqual(dialogs, []);
        });
    });

    it("liste vide au départ : « Aucun tournoi trouvé. »", async () => {
        await openSearch();
        await poll(async () => /Aucun tournoi trouvé\./.test(await text("#card_container")), "message attendu");
    });

    it("un tournoi sans sport affiche « Sport non défini »", async () => {
        await create("Sans sport", "", "2026-03-03");
        await openSearch();
        await waitCards(1);
        assert.match(await cards().first().textContent(), /Sport non défini/);
    });

    it("le nom d'un tournoi est affiché comme du texte (pas d'injection HTML)", async () => {
        const evil = '<img src=x onerror="window.__xss=1">';
        await create(evil, "Others", "2026-03-03");
        await openSearch();
        await waitCards(1);
        assert.deepEqual(await cardNames(), [evil]);
        assert.equal(await page.evaluate(() => window.__xss), undefined);
        assert.equal(await page.locator("#card_container img").count(), 0);
    });

    it("un tournoi créé depuis l'interface apparaît dans la recherche avec son nom, son sport et sa date", async () => {
        await startNew();
        await addTeams(["A", "B", "C"]);
        await page.click("#btn_teamsValidation");
        await page.fill("#input_tournamentName", "Ma coupe");
        await page.selectOption("#select_tournamentSport", "Badminton");
        await page.fill("#input_dateTournament", "2026-09-12");
        await page.fill("#input_nbGameSet", "1");
        await page.fill("#input_nbSetPoint", "5");
        await page.fill("#input_pointSpread", "2");
        await page.click("#btn_TournamentTypeValidation");
        await page.locator("#div_PLAY").waitFor({ state: "visible" });

        await page.click("#btn_comeBack");
        await page.click("#follow_tournament");
        await waitCards(1);
        const text1 = await cards().first().textContent();
        assert.match(text1, /Ma coupe/);
        assert.match(text1, /Badminton/);
        assert.match(text1, /12\/09\/2026/);
    });

    it("un tournoi créé depuis l'interface sans date prend la date du jour", async () => {
        await startNew();
        await addTeams(["A", "B", "C"]);
        await page.click("#btn_teamsValidation");
        await page.fill("#input_tournamentName", "Aujourd'hui");
        await page.fill("#input_nbSetPoint", "5");
        await page.fill("#input_pointSpread", "2");
        assert.equal(await page.inputValue("#input_dateTournament"), "");
        await page.click("#btn_TournamentTypeValidation");
        await page.locator("#div_PLAY").waitFor({ state: "visible" });

        const today = await page.evaluate(() => {
            const d = new Date(), p = n => String(n).padStart(2, "0");
            return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`;
        });
        await page.click("#btn_comeBack");
        await page.click("#follow_tournament");
        await waitCards(1);
        assert.match(await cards().first().textContent(), new RegExp(today));
    });

    it("un tournoi créé sans date ne doit pas afficher « Invalid Date » ni « 1970 »",
        async () => {
            await create("Sans date", "Others", "");
            await openSearch();
            await waitCards(1);
            assert.doesNotMatch(await cards().first().textContent(), /Invalid Date|1970/);
        });

    it("la date affichée ne doit pas dépendre du fuseau horaire du visiteur",
        async () => {
            await create("Fuseau", "Others", "2026-07-14");
            const ctx = await newContext({ timezoneId: "America/Los_Angeles" });
            try {
                const p = await ctx.newPage();
                await p.goto(server.baseUrl);
                await authReady(p);
                await p.click("#follow_tournament");
                const card = p.locator("#card_container .btn_tournamentCard");
                await card.first().waitFor();
                assert.match(await card.first().textContent(), /14\/07\/2026/);
            } finally {
                await ctx.close();
            }
        });
});
