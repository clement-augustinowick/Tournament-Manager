//
// Clément Augustinowick
//

const MIN_TEAMS = 3;

let teamID = 1;

function initCreationForm() {
    document.getElementById("input_teamName").value = `équipe${teamID}`;

    document.getElementById("select_tournamentType").addEventListener("change", updateTypeSpecificForm);
    updateTypeSpecificForm();
}

function updateTypeSpecificForm() {
    const type = tournamentTypes[document.getElementById("select_tournamentType").value];

    document.getElementById("div_selectNbGame").style.display = type?.usesNbGame ? "flex" : "none";
    document.getElementById("tournamentDescription").textContent = type?.description ?? "";
}

///////////////////////////////////////////////////////////////////////////////////////////////////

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

    document.getElementById("select_tournamentType").value = "RoundRobin";
    updateTypeSpecificForm();
}

function AddTeamToList() {
    const input = document.getElementById("input_teamName");
    const name = input.value.trim();

    if (!name) return;

    if (state.teamsList.some(team => team.name === name)) {
        alert(`Le nom d'équipe '${name}' a déjà été choisi !`);
        input.value = `équipe${teamID}`;
        return;
    }

    state.teamsList.push({ name, teamNumber: teamID });

    teamID++;
    input.value = `équipe${teamID}`;

    document.getElementById("btn_teamsValidation").disabled =
        state.teamsList.length < MIN_TEAMS;

    DisplayTeamsList();
}

function RemoveTeamFromList(id) {
    state.teamsList = state.teamsList.filter(team => team.teamNumber !== id);

    document.getElementById("btn_teamsValidation").disabled =
        state.teamsList.length < MIN_TEAMS;

    DisplayTeamsList();
}

function DisplayTeamsList() {
    const list = document.getElementById("list_teamValidation");

    list.replaceChildren(...state.teamsList.map(team =>
        el("li", {}, [
            el("div", { className: "list_teamValidationContent" }, [
                el("span", { text: team.name }),
                el("button", {
                    className: "btn_deleteTeam",
                    text: "❌",
                    onclick: () => RemoveTeamFromList(team.teamNumber)
                })
            ])
        ])
    ));
}

///////////////////////////////////////////////////////////////////////////////////////////////////

async function MoveToTournamentSpecForm() {
    if (state.teamsList.length < MIN_TEAMS) return;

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

function todayLocalISO() {
    const now = new Date();
    const pad = n => String(n).padStart(2, "0");
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

async function GetTournamentInfos() {
    let sportName = document.getElementById("select_tournamentSport").value;
    if (sportName === "") sportName = "Others";

    try {
        const result = await api("/api/tournament", {
            method: "POST",
            body: JSON.stringify({
                teams: state.teamsList,
                name: document.getElementById("input_tournamentName").value.trim(),
                sport: sportName,
                date: document.getElementById("input_dateTournament").value || todayLocalISO(),
                tournamentType: document.getElementById("select_tournamentType").value,
                nbGame: document.getElementById("input_nbGame").valueAsNumber,
                nbGameSet: document.getElementById("input_nbGameSet").valueAsNumber,
                nbSetPoint: document.getElementById("input_nbSetPoint").valueAsNumber,
                pointSpread: document.getElementById("input_pointSpread").valueAsNumber
            })
        });

        state = result.state;
        tournamentId = result.id;

        tournamentMeta = {
            name: document.getElementById("input_tournamentName").value.trim(),
            sport: sportName,
            date: document.getElementById("input_dateTournament").value || todayLocalISO()
        };

        location.hash = tournamentId;
        user.state = "administrator";

        displayTournament();
        switchPages("form_selectTournamentSpec", "div_PLAY", { reset: true });
    } catch (error) {
        showError(error);
    }
}
