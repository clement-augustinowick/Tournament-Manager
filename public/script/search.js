//
// Clément Augustinowick
//

const sportLabels = {
    Badminton: "Badminton",
    TableTennis: "Tennis de table",
    VolleyBall: "Volley-ball",
    Others: "Autre"
};

let searchRequestId = 0;

function goToTournamentResearch() {
    user.state = "visitor";

    switchPages("home", "tournament_research");

    SearchTournament();
}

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

function initSearch() {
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
