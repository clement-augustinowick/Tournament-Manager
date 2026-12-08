//
// Clément Augustinowick
//

let currentMatchRef = null; // { roundId, matchId }

function findMatch(roundId, matchId) {
    const round = state.matches.find(r => r.id === roundId);
    return round?.matches.find(m => m.id === matchId) ?? null;
}

function applyOverlayPermissions() {
    const isAdmin = user.state === "administrator";

    document.getElementById("div_inputResult").style.display = isAdmin ? "" : "none";
    document.getElementById("btn_validSetResult").disabled = !isAdmin;
}

function fillMatchOverlay(match) {
    document.getElementById("overlayMatchTitle").textContent =
        `${match.team1.name} VS ${match.team2.name}`;

    document.getElementById("p_nbSetTeam1").textContent = match.team1Sets;
    document.getElementById("p_nbSetTeam2").textContent = match.team2Sets;
    document.getElementById("p_inputSetResult").textContent =
        `Set ${match.set.length + 1} :`;

    displaySetResult(match.set);
}

function ShowMatchOverlay(roundID, matchID) {
    const match = findMatch(roundID, matchID);
    if (!match) return;

    currentMatchRef = { roundId: roundID, matchId: matchID };

    document.getElementById("overlayInputResult").style.display = "flex";
    fillMatchOverlay(match);
}

function CloseMatchOverlay() {
    currentMatchRef = null;

    document.getElementById("overlayInputResult").style.display = "none";
    document.getElementById("div_overlayContentResult").innerHTML = "";
    document.getElementById("inputTeam1").value = 0;
    document.getElementById("inputTeam2").value = 0;
}

async function ValidInputSetResult() {
    if (user.state != "administrator" || !currentMatchRef) {
        return;
    }

    const { roundId, matchId } = currentMatchRef;
    const inputTeam1 = document.getElementById("inputTeam1").valueAsNumber;
    const inputTeam2 = document.getElementById("inputTeam2").valueAsNumber;

    try {
        const result = await api(
            `/api/matches/${roundId}/${matchId}/score`,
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

        fillMatchOverlay(findMatch(roundId, matchId));

        const type = getTournamentType(state.tournamentInfos.tournamentType);
        if (type.onScoreSaved) {
            type.onScoreSaved();
        } else {
            type.render();
        }

        document.getElementById("inputTeam1").value = 0;
        document.getElementById("inputTeam2").value = 0;
    } catch (error) {
        showError(error);
    }
}

function displaySetResult(setResult) {
    const divSetResult = document.getElementById("div_overlayContentResult");

    divSetResult.replaceChildren(...setResult.map((result, index) =>
        el("div", { style: "display: flex; gap: 10px;" }, [
            el("p", { text: `Set ${index + 1} :` }),
            el("div", { className: "div_resultText" }, [
                el("p", { text: result.score1 }),
                el("p", { text: "-" }),
                el("p", { text: result.score2 })
            ])
        ])
    ));
}
