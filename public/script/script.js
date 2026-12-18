//
// Clément Augustinowick
//
// Ordre de chargement (voir index.html) :
//   script.js -> auth.js -> creation.js -> search.js -> matchOverlay.js -> tournaments/*.js
//

const user = {
    state: "visitor"
};

let state = {
    teamsList: [],
    tournamentInfos: {},
    matches: [],
    currentRound: 1
};

let tournamentId = null;

let tournamentMeta = { name: "", sport: "Others", date: null };

const typeLabels = {
    RoundRobin: "Round Robin",
    SimpleKO: "Simple KO"
};

///////////////////////////////////////////////////////////////////////////////////////////////////

const tournamentTypes = {};

function registerTournamentType(name, definition) {
    tournamentTypes[name] = definition;
}

function getTournamentType(name) {
    const type = tournamentTypes[name];

    if (!type) {
        throw new Error(`Le type de tournoi "${name}" n'est pas géré côté affichage.`);
    }

    return type;
}

///////////////////////////////////////////////////////////////////////////////////////////////////
// Helper création DOM

function el(tag, { id, className, text, lines, style, onclick } = {}, children = []) {
    const node = document.createElement(tag);

    if (id) node.id = id;
    if (className) node.className = className;
    if (style) node.style.cssText = style;
    if (onclick) node.onclick = onclick;
    if (text !== undefined) node.textContent = text;

    if (lines) {
        lines.forEach((line, i) => {
            if (i > 0) node.appendChild(document.createElement("br"));
            node.appendChild(document.createTextNode(line));
        });
    }

    children.forEach(child => node.appendChild(child));
    return node;
}

///////////////////////////////////////////////////////////////////////////////////////////////////

async function api(url, options = {}) {
    const headers = { "Content-Type": "application/json", ...options.headers };

    const token = await getAccessToken();
    if (token) headers.Authorization = `Bearer ${token}`;

    const response = await fetch(url, { ...options, headers });
    const data = await response.json();

    if (!response.ok || data.success === false) {
        throw new Error(data.error || "Erreur serveur.");
    }

    return data;
}

function showError(error) {
    console.error(error);
    alert(error.message);
}

///////////////////////////////////////////////////////////////////////////////////////////////////
// Navigation

const pages = ["home", "form_auth", "form_addTeams", "form_selectTournamentSpec", "tournament_research", "div_PLAY"];
let currentPage = "home";
let pageHistory = [];
let afterAuthPage = null;
const btn_comeBack = document.getElementById("btn_comeBack");

function switchPages(_current, nextPage, { replace = false, reset = false } = {}){
    if (nextPage === "form_addTeams" && !currentUser()) {
        afterAuthPage = "form_addTeams";
        nextPage = "form_auth";
    }

    if (nextPage === "form_auth"){
        showAuthForm();
    }

    if (reset){
        pageHistory = ["home"];
    } else if (!replace && nextPage !== currentPage) {
        pageHistory.push(currentPage);
    }

    showPage(nextPage);
}

function showPage(page){
    for (const p of pages) {
        document.getElementById(p).style.display = "none";
    }

    document.getElementById(page).style.display = "flex";
    btn_comeBack.style.display = page === "home" ? "none" : "";
    currentPage = page;

    saveNavigation();
}

function goBack() {
    if (currentPage === "div_PLAY") {
        leaveTournament();
    }

    if (currentPage === "form_addTeams"){
        resetCreation();
    }

    if (currentPage === "form_auth") {
        afterAuthPage = null;
    }

    showPage(pageHistory.pop() ?? "home");
}

function leaveTournament() {
    history.replaceState(null, "", location.pathname + location.search);

    CloseMatchOverlay();
    document.getElementById("tournamentView").replaceChildren();

    tournamentId = null;
    user.state = "visitor";
    tournamentMeta = { name: "", sport: "Others", date: null };

    resetCreation();
}

const NAV_KEY = "navigation";

function saveNavigation() {
    try {
        sessionStorage.setItem(NAV_KEY, JSON.stringify({ currentPage, pageHistory }));
    } catch {
        console.log("Aucune session trouvé.");
    }
}

function restoreNavigation() {
    let saved = null;

    try {
        saved = JSON.parse(sessionStorage.getItem(NAV_KEY));
    } catch {
        return;
    }

    if (!saved || !Array.isArray(saved.pageHistory)) return;

    const restorable = ["home", "tournament_research"];
    const history = saved.pageHistory.filter(p => restorable.includes(p));

    if (location.hash.length > 1) {
        if (saved.currentPage === "div_PLAY") {
            pageHistory = history;
            currentPage = "div_PLAY";
        }
        return;
    }

    if (saved.currentPage === "tournament_research") {
        pageHistory = history;
        showPage("tournament_research");
        SearchTournament();
    }
}

///////////////////////////////////////////////////////////////////////////////////////////////////
// Affichage tournoi

function renderTournamentHeader() {
    const infos = state.tournamentInfos;
    const type = tournamentTypes[infos.tournamentType];
    const setText = (id, value) => { document.getElementById(id).textContent = value; };

    setText("info_name", tournamentMeta.name);
    setText("info_sport", sportLabels[tournamentMeta.sport] ?? "Sport non défini");
    setText("info_date", formatTournamentDate(tournamentMeta.date));
    setText("info_type", typeLabels[infos.tournamentType] ?? infos.tournamentType);
    setText("info_nbGame", infos.nbGame);
    setText("info_nbGameSet", infos.nbGameSet);
    setText("info_nbSetPoint", infos.nbSetPoint);
    setText("info_pointSpread", infos.pointSpread);

    document.getElementById("info_nbGameRow").style.display = type?.usesNbGame ? "" : "none";
}

function displayTournament() {
    const type = getTournamentType(state.tournamentInfos.tournamentType);

    renderTournamentHeader();
    document.getElementById("tournamentView").replaceChildren(...type.buildView());
    type.render();

    applyOverlayPermissions();
}

async function openTournament(id) {
    const result = await api(`/api/tournaments/${id}`);
    state = result.state;
    tournamentId = result.id;
    tournamentMeta = {
        name: result.name,
        sport: result.sport,
        date: result.started_date
    };

    const me = currentUser();
    user.state = me && result.administrator === me.id ? "administrator" : "visitor";

    switchPages("", "div_PLAY");
    displayTournament();
}

async function resumeFromUrl() {
    const id = location.hash.slice(1);
    if (!id) return;

    try {
        await openTournament(id);
    } catch (error) {
        history.replaceState(null, "", location.pathname + location.search);
        pageHistory = [];
        showPage("home");
        console.warn("Impossible de reprendre le tournoi :", error.message);
    }
}

///////////////////////////////////////////////////////////////////////////////////////////////////
// Démarrage

document.addEventListener("DOMContentLoaded", () => {
    initCreationForm();
    initSearch();
    initAuthForm();

    restoreNavigation();
    initAuth().then(resumeFromUrl);
});
