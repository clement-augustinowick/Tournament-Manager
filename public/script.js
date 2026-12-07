//
// Clément Augustinowick
//

const user = {
    state: "visitor"
}

const tournamentDescriptions = {
    RoundRobin: "* Chaque équipe rencontre toutes les autres équipes.",
    NombreDeParties: "* Chaque équipe joue un nombre défini de parties. À chaque tour les rencontres sont tirées au sort.",
    SimpleKO: "* Les équipes sont placées dans un tableau de rencontre à élimination directe.",
    DoubleKO: "* Les équipes qui perdent au premier tour sont replacées dans un second tableau.",
    TournoisSuisse: "* Chaque équipe joue un nombre défini de parties. Les rencontres sont tirées au sort en fonction des performances.",
    TournoisPoule: "* Les équipes sont réparties dans différents groupes.",
    TournoisPouleTableau: "* Les équipes sont réparties dans différents groupes puis placées dans un tableau à élimination directe."
};

let state = {
    teamsList: [],
    tournamentInfos: {},
    matches: [],
    currentRound: 1
};

let tournamentId = null;

let currentMatch = 1;


let supabaseClient = null;

let currentSession = null;

let authMode = "login";


///////////////////////////////////////////////////////////////////////////////////////////////////

async function api(url, options = {}) {
    const headers = { "Content-Type": "application/json", ...options.headers };

    if (supabaseClient) {
        const { data } = await supabaseClient.auth.getSession();
        if (data.session) headers.Authorization = `Bearer ${data.session.access_token}`;
    }

    const response = await fetch(url, { ...options, headers });
    const data = await response.json();

    if (!response.ok || data.success === false) {
        throw new Error(data.error || "Erreur serveur.");
    }

    return data;
}

///////////////////////////////////////////////////////////////////////////////////////////////////

function showError(error) {
    console.error(error);
    alert(error.message);
}

///////////////////////////////////////////////////////////////////////////////////////////////////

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
    CloseRankOverlay();

    tournamentId = null;
    user.state = "visitor";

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

let teamID = 1;

function resetCreation() {
    state = { teamsList: [], tournamentInfos: {}, matches: [], currentRound: 1 };
    teamID = 1;

    document.getElementById("input_teamName").value = `équipe${teamID}`;
    document.getElementById("btn_teamsValidation").disabled = true;
    DisplayTeamsList();

    resetTournamentSpecForm();
}

function resetTournamentSpecForm() {
    document.getElementById("input_tournamentName").value = "Mon tournoi";
    document.getElementById("select_tournamentSport").value = "";
    document.getElementById("input_dateTournament").value = "";
    document.getElementById("input_nbGame").value = 1;
    document.getElementById("input_nbGameSet").value = 1;
    document.getElementById("input_nbSetPoint").value = 1;
    document.getElementById("input_pointSpread").value = 1;

    select.value = "RoundRobin";
    select.dispatchEvent(new Event("change"));
}

document.getElementById("input_teamName").value = `équipe${teamID}`;

function AddTeamToList() {
    const input = document.getElementById("input_teamName");
    const name = input.value.trim();

    if (!name) return;

    if (state.teamsList.some(team => team.name === name)) {
        alert(`Le nom d'équipe '${name}' a déjà été choisi !`);
        input.value = `équipe${teamID}`;
        return;
    }

    state.teamsList.push({
        name,
        teamNumber: teamID,
        nbVictory: 0,
        nbSetWon: 0,
        goalAverage: 0
    });

    teamID++;
    input.value = `équipe${teamID}`;

    document.getElementById("btn_teamsValidation").disabled =
        state.teamsList.length < 3;

    DisplayTeamsList();
}

function RemoveTeamFromList(id) {
    state.teamsList = state.teamsList.filter(team => team.teamNumber !== id);

    document.getElementById("btn_teamsValidation").disabled =
        state.teamsList.length < 3;

    DisplayTeamsList();
}

function DisplayTeamsList() {
    const list = document.getElementById("list_teamValidation");
    list.innerHTML = "";

    state.teamsList.forEach(team => {
        const li = document.createElement("li");
        const div = document.createElement("div");
        div.classList.add("list_teamValidationContent");

        const span = document.createElement("span");
        span.textContent = team.name;

        const btn = document.createElement("button");
        btn.textContent = "❌";
        btn.classList.add("btn_deleteTeam");
        btn.addEventListener("click", () => RemoveTeamFromList(team.teamNumber));

        div.appendChild(span);
        div.appendChild(btn);
        li.appendChild(div);
        list.appendChild(li);
    });
}

///////////////////////////////////////////////////////////////////////////////////////////////////

async function MoveToTournamentSpecForm() {
    if (state.teamsList.length < 3) return;

    try {
        const result = await api("/api/teams", {
            method: "POST",
            body: JSON.stringify({ teams: state.teamsList })
        });

        state = result.state;

        switchPages("form_addTeams", "form_selectTournamentSpec");
    } catch (error) {
        showError(error);
    }
}

const select = document.getElementById("select_tournamentType");
const selectNbGame = document.getElementById("div_selectNbGame");
const description = document.getElementById("tournamentDescription");

description.innerHTML = tournamentDescriptions[select.value];

select.addEventListener("change", function () {
    selectNbGame.style.display =
        this.value === "NombreDeParties" || this.value === "TournoisSuisse"
            ? "flex"
            : "none";

    description.innerHTML = tournamentDescriptions[this.value];
});

async function GetTournamentInfos() {
    const nbSetPoint = document.getElementById("input_nbSetPoint").valueAsNumber;
    const pointSpread = document.getElementById("input_pointSpread").valueAsNumber;

    if (pointSpread > nbSetPoint){
        alert("Le nombre de point nécessaire pour gagner une manche/un set doit être supérieur ou égale au nombre de point d'écart nécessaire pour gagner.");
        return;
    }

    const sportName = document.getElementById("select_tournamentSport").value;
    if (sportName === "") sportName = "Others";

    try {
        const result = await api("/api/tournament", {
            method: "POST",
            body: JSON.stringify({
                teams: state.teamsList,
                name: document.getElementById("input_tournamentName").value.trim(),
                sport: sportName,
                date: document.getElementById("input_dateTournament").value || todayLocalISO(),
                tournamentType: select.value,
                nbGame: document.getElementById("input_nbGame").valueAsNumber,
                nbGameSet: document.getElementById("input_nbGameSet").valueAsNumber,
                nbSetPoint: nbSetPoint,
                pointSpread: pointSpread
            })
        });

        state = result.state;
        tournamentId = result.id;
        location.hash = tournamentId;
        user.state = "administrator";

        displayTournament();
        switchPages("form_selectTournamentSpec", "div_PLAY", { reset: true });
    } catch (error) {
        showError(error);
    }
}


const tournamentDisplayBuilders = {
    RoundRobin: displayRoundRobinTournament
};

function displayTournament() {
    const builder = tournamentDisplayBuilders[state.tournamentInfos.tournamentType];

    if (!builder) {
        throw new Error(`Le type de tournoi "${state.tournamentInfos.tournamentType}" n'est pas géré côté affichage.`);
    }

    builder();
}

function displayRoundRobinTournament() {
    CreateScorePanel();
    CreateRoundsPanel();

    const isAdmin = user.state === "administrator";

    document.getElementById("div_inputResult").style.display = isAdmin ? "" : "none";
    document.getElementById("btn_validSetResult").disabled = !isAdmin;
}

function CreateScorePanel() {
    const panel = document.getElementById("div_scorePanel");
    panel.innerHTML = "";

    state.teamsList.forEach(team => {
        const div = document.createElement("div");
        div.classList.add("div_scoreTeam");

        const name = document.createElement("div");
        name.classList.add("div_panelTeamName");
        name.textContent = team.name;

        const victory = document.createElement("div");
        victory.classList.add("div_panelTeamStat");
        victory.textContent = team.nbVictory;
        victory.id = `${team.name}NbVictory`;

        const sets = document.createElement("div");
        sets.classList.add("div_panelTeamStat");
        sets.textContent = team.nbSetWon;
        sets.id = `${team.name}NbSetWon`;

        const average = document.createElement("div");
        average.classList.add("div_panelTeamStat");
        average.textContent = team.goalAverage;
        average.id = `${team.name}GoalAverage`;

        div.append(name, victory, sets, average);
        panel.appendChild(div);
    });
}

function CreateRoundsPanel() {
    const container = document.getElementById("div_rounds");
    container.innerHTML = "";

    state.matches.forEach((round, index) => {
        const divRound = document.createElement("div");
        divRound.classList.add("div_round");
        divRound.id = `div_round${index + 1}`;

        if (round.id !== state.currentRound) divRound.classList.add("hidden");

        const h3 = document.createElement("h3");
        h3.textContent = `Round ${round.id}`;
        divRound.appendChild(h3);

        const matches = document.createElement("div");
        matches.classList.add("div_roundMatches");

        round.matches.forEach(match => {
            const btn = document.createElement("button");
            btn.classList.add("btn_roundMatche");
            btn.textContent = `${match.team1.name} VS ${match.team2.name}`;
            btn.addEventListener("click", () => ShowMatchOverlay(round.id, match.id));
            matches.appendChild(btn);
        });

        divRound.appendChild(matches);
        container.appendChild(divRound);
    });
}

///////////////////////////////////////////////////////////////////////////////////////////////////

function PreviousRound() {
    if (state.currentRound > 1) {
        document.getElementById(`div_round${state.currentRound}`).classList.add("hidden");
        state.currentRound--;
        document.getElementById(`div_round${state.currentRound}`).classList.remove("hidden");
    }
}

function NextRound() {
    if (state.currentRound < state.matches.length) {
        document.getElementById(`div_round${state.currentRound}`).classList.add("hidden");
        state.currentRound++;
        document.getElementById(`div_round${state.currentRound}`).classList.remove("hidden");
    }
}

function ShowMatchOverlay(roundID, matchID) {
    currentMatch = matchID;

    const round = state.matches.find(r => r.id === roundID);
    const match = round.matches.find(m => m.id === matchID);

    document.getElementById("overlayInputResult").style.display = "flex";
    document.getElementById("overlayMatchTitle").textContent =
        `${match.team1.name} VS ${match.team2.name}`;

    const score1 = match.set.filter(res => res.score1 > res.score2).length;
    const score2 = match.set.filter(res => res.score2 > res.score1).length;

    document.getElementById("p_nbSetTeam1").textContent = score1;
    document.getElementById("p_nbSetTeam2").textContent = score2;
    document.getElementById("p_inputSetResult").textContent =
        `Set ${match.set.length + 1} :`;

    displaySetResult(match.set);
}

function CloseMatchOverlay() {
    document.getElementById("overlayInputResult").style.display = "none";
    document.getElementById("div_overlayContentResult").innerHTML = "";
    document.getElementById("inputTeam1").value = 0;
    document.getElementById("inputTeam2").value = 0;
}

function CloseRankOverlay() {
    document.getElementById("overlayRank").style.display = "none";
    document.getElementById("div_rankList").innerHTML = "";
}

///////////////////////////////////////////////////////////////////////////////////////////////////

async function ValidInputSetResult() {
    if (user.state != "administrator"){
        return;
    }

    const inputTeam1 = document.getElementById("inputTeam1").valueAsNumber;
    const inputTeam2 = document.getElementById("inputTeam2").valueAsNumber;

    try {
        const result = await api(
            `/api/matches/${state.currentRound}/${currentMatch}/score`,
            {
                method: "POST",
                body: JSON.stringify({
                    id: tournamentId,
                    score1: inputTeam1,
                    score2: inputTeam2
                })
            }
        );

        state = result.state;

        const round = state.matches.find(r => r.id === state.currentRound);
        const match = round.matches.find(m => m.id === currentMatch);

        const score1 = match.set.filter(res => res.score1 > res.score2).length;
        const score2 = match.set.filter(res => res.score2 > res.score1).length;

        document.getElementById("p_nbSetTeam1").textContent = score1;
        document.getElementById("p_nbSetTeam2").textContent = score2;
        document.getElementById("p_inputSetResult").textContent =
            `Set ${match.set.length + 1} :`;

        displaySetResult(match.set);
        CreateScorePanel();

        document.getElementById("inputTeam1").value = 0;
        document.getElementById("inputTeam2").value = 0;
    } catch (error) {
        showError(error);
    }
}

function displaySetResult(setResult) {
    const divSetResult = document.getElementById("div_overlayContentResult");
    divSetResult.innerHTML = "";

    setResult.forEach((result, index) => {
        const div = document.createElement("div");
        div.style.display = "flex";
        div.style.gap = "10px";

        const divResult = document.createElement("div");
        divResult.classList.add("div_resultText");

        const p1 = document.createElement("p");
        p1.textContent = `Set ${index + 1} :`;

        const p2 = document.createElement("p");
        p2.textContent = result.score1;

        const p3 = document.createElement("p");
        p3.textContent = "-";

        const p4 = document.createElement("p");
        p4.textContent = result.score2;

        div.append(p1);
        divResult.append(p2, p3, p4);
        div.appendChild(divResult);
        divSetResult.appendChild(div);
    });
}

async function CalculateRanking() {
    try {
        const result = await api("/api/ranking", {
            method: "POST",
            body: JSON.stringify({ id: tournamentId })
        });
        
        const ranking = result.ranking;

        document.getElementById("overlayRank").style.display = "flex";

        const div = document.getElementById("div_rankList");
        div.innerHTML = "";

        let rank = 0;
        let previous = null;

        ranking.forEach(team => {
            if (
                !previous ||
                team.nbVictory !== previous.nbVictory ||
                team.nbSetWon !== previous.nbSetWon ||
                team.goalAverage !== previous.goalAverage
            ) {
                rank++;
            }

            const list = document.createElement("div");
            list.classList.add("overlayRankContent");

            const position = document.createElement("p");
            position.textContent = rank;

            const name = document.createElement("p");
            name.textContent = team.name;

            const victories = document.createElement("p");
            victories.textContent = "";

            list.append(position, name, victories);
            div.appendChild(list);

            previous = team;
        });
    } catch (error) {
        showError(error);
    }
}

///////////////////////////////////////////////////////////////////////////////////////////////////

const sportLabels = {
    Badminton: "Badminton",
    TableTennis: "Tennis de table",
    Others: "Autre"
};

function goToTournamentResearch() {
    user.state = "visitor";

    switchPages("home", "tournament_research");

    SearchTournament();
}

let searchRequestId = 0;

async function SearchTournament() {
    const requestId = ++searchRequestId;
    const params = new URLSearchParams();

    const search = document.getElementById("search_input").value.trim();
    const sport = document.getElementById("select_sportName").value;
    const date = document.getElementById("input_date").value;

    if (search) params.set("search", search);
    if (sport !== "All") params.set("sport", sport);
    if (date) params.set("date", date);

    try {
        const result = await api(`/api/tournaments?${params}`);

        if (requestId !== searchRequestId) return;

        displayResearchResults(result.tournaments);
    } catch (error) {
        showError(error);
    }
}

function ResetFilter(){
    document.getElementById("search_input").value = "";
    document.getElementById("select_sportName").value = "All";
    document.getElementById("input_date").value = "";

    SearchTournament();
}

function setupSearchListeners() {
    const searchInput = document.getElementById("search_input");
    const sportSelect = document.getElementById("select_sportName");
    const dateInput = document.getElementById("input_date");

    searchInput.addEventListener("input", () => {
        if (searchInput.value.trim() === "") {
            SearchTournament();
        }
    });

    searchInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
            SearchTournament();
        }
    });

    document.getElementById("searchBtn").addEventListener("click", SearchTournament);
    sportSelect.addEventListener("change", SearchTournament);
    dateInput.addEventListener("change", SearchTournament);
}

setupSearchListeners();

// Affiche AAAA-MM-JJ en JJ/MM/AAAA sans passer par Date (évite le décalage de fuseau horaire).
function todayLocalISO() {
    const now = new Date();
    const pad = n => String(n).padStart(2, "0");
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function formatTournamentDate(value) {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value ?? ""));
    return match ? `${match[3]}/${match[2]}/${match[1]}` : "Date non renseignée";
}

function displayResearchResults(tournaments) {
    const container = document.getElementById("card_container");
    container.innerHTML = "";

    if (tournaments.length === 0) {
        const empty = document.createElement("p");
        empty.textContent = "Aucun tournoi trouvé.";
        container.appendChild(empty);
        return;
    }

    tournaments.forEach(t => {
        const card = document.createElement("button");
        card.classList.add("btn_tournamentCard");

        const name = document.createElement("strong");
        name.textContent = t.name;

        const details = document.createElement("span");
        const sportName = sportLabels[t.sport] != "Autre" ? sportLabels[t.sport] : "Sport non défini";
        details.textContent = `${sportName ?? "Sport non défini"} · ` + formatTournamentDate(t.started_date);

        card.append(name, details);
        card.addEventListener("click", () => {
            location.hash = t.id;
            openTournament(t.id).catch(showError);
        });

        container.appendChild(card);
    });
}

///////////////////////////////////////////////////////////////////////////////////////////////////

async function openTournament(id) {
    const result = await api(`/api/tournaments/${id}`);
    state = result.state;
    tournamentId = result.id;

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

function currentUser() {
    return currentSession?.user ?? null;
}

async function initAuth() {
    try {
        const config = await fetch("/api/config").then(r => r.json());
        supabaseClient = supabase.createClient(config.supabaseUrl, config.supabasePublishableKey);

        const { data } = await supabaseClient.auth.getSession();
        currentSession = data.session;

        supabaseClient.auth.onAuthStateChange((_event, session) => {
            currentSession = session;
            updateUserBar();
        });

        updateUserBar();
    } catch (error) {
        console.warn("Authentification indisponible :", error.message);
    }
}

function updateUserBar() {
    const me = currentUser();

    document.getElementById("userBarName").textContent = me ? (me.email) : "visiteur";
    document.getElementById("btn_log").textContent = me ? "Déconnexion" : "Connexion";
}

function showAuthForm() {
    setAuthMode("login");
    setAuthMessage("");
    document.getElementById("form_auth").style.display = "flex";
}

function setAuthMode(mode) {
    authMode = mode;
    const signup = mode === "signup";

    document.getElementById("authTitle").textContent = signup ? "Création de compte" : "Connexion";
    document.getElementById("btn_authSubmit").textContent = signup ? "Créer mon compte" : "Se connecter";
    document.getElementById("btn_authSwitch").textContent =
        signup ? 'Déjà un compte ?\nSe connecter' : "Pas de compte ?\nCréer un compte";
    document.getElementById("input_authPassword").autocomplete =
        signup ? "new-password" : "current-password";
}

function toggleAuth() {
    if (currentUser()) {
        LogOut();
        return;
    }

    afterAuthPage = null;
    switchPages(null, "form_auth");
}

function ToggleAuthMode() {
    setAuthMode(authMode === "login" ? "signup" : "login");
    setAuthMessage("");
}

function setAuthMessage(text, type = "error") {
    const el = document.getElementById("authMessage");
    el.textContent = text;
    el.className = type;
}

function translateAuthError(error) {
    const messages = {
        "Invalid login credentials": "Email ou mot de passe incorrect.",
        "Email not confirmed": "Confirmez d'abord votre adresse email.",
        "User already registered": "Un compte existe déjà avec cet email.",
        "Password should be at least 6 characters.": "Le mot de passe doit faire au moins 6 caractères."
    };

    return messages[error.message] ?? error.message;
}

async function SubmitAuth() {
    if (!supabaseClient) {
        setAuthMessage("Service d'authentification indisponible.");
        return;
    }

    const email = document.getElementById("input_authEmail").value.trim();
    const password = document.getElementById("input_authPassword").value;

    if (!email || !password) {
        setAuthMessage("Email et mot de passe requis.");
        return;
    }

    const button = document.getElementById("btn_authSubmit");
    button.disabled = true;
    setAuthMessage("");

    try {
        if (authMode === "signup") {
            const { data, error } = await supabaseClient.auth.signUp({
                email,
                password
            });

            if (error) throw error;

            if (!data.session) {
                setAuthMode("login");
                setAuthMessage("Compte créé ! Confirmez votre adresse email, puis connectez-vous.", "description");
                return;
            }
        } else {
            const { error } = await supabaseClient.auth.signInWithPassword({ email, password });
            if (error) throw error;
        }

        const { data } = await supabaseClient.auth.getSession();
        currentSession = data.session;
        updateUserBar();

        document.getElementById("input_authPassword").value = "";
        
        if (afterAuthPage) {
            const target = afterAuthPage;
            afterAuthPage = null;
            switchPages(null, target, { replace: true });
        } else {
            goBack();

            if (currentPage === "div_PLAY" && tournamentId) {
                await openTournament(tournamentId);
            }
        }
    } catch (error) {
        setAuthMessage(translateAuthError(error));
    } finally {
        button.disabled = false;
    }
}

async function LogOut() {
    const button = document.getElementById("btn_log");
    button.disabled = true;

    try {
        await supabaseClient?.auth.signOut();

        currentSession = null;
        updateUserBar();

        pageHistory = pageHistory.filter(p => !["form_addTeams", "form_selectTournamentSpec", "form_auth"].includes(p));
        saveNavigation();
        if (currentPage === "div_PLAY" && tournamentId) {
            CloseMatchOverlay();
            await openTournament(tournamentId);
            return;
        }

        if (currentPage === "form_addTeams" || currentPage === "form_selectTournamentSpec") {
            resetCreation();
            pageHistory = [];
            showPage("home");
        }
    } finally {
        button.disabled = false;
    }
}

for (const id of ["input_authEmail", "input_authPassword"]) {
    document.getElementById(id).addEventListener("keydown", event => {
        if (event.key === "Enter") SubmitAuth();
    });
}

///////////////////////////////////////////////////////////////////////////////////////////////////

restoreNavigation();
initAuth().then(resumeFromUrl);
