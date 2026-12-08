//
// Clément Augustinowick
//

(() => {
    function buildView() {
        const statHeader = lines =>
            el("div", { className: "div_panelTeamStat" }, [el("h5", { lines })]);

        const scorePanel = el("div", { id: "div_teamScore", className: "div_matches" }, [
            el("h3", { text: "PANNEAU DES SCORES" }),

            el("div", { id: "div_scorePanelTitle" }, [
                el("div", { className: "div_scoreTeam" }, [
                    el("div", { className: "div_panelTeamName" }, [el("h5", { text: "Equipes" })]),
                    statHeader(["Victoire"]),
                    statHeader(["Set/Manche", "gagné"]),
                    statHeader(["Goal", "Average"])
                ])
            ]),

            el("div", { id: "div_scorePanel" }),

            el("button", {
                id: "btn_calculRank",
                className: "btn",
                text: "Afficher le classement",
                onclick: () => CalculateRanking()
            })
        ]);

        const rankOverlay = el("div", { id: "overlayRank", className: "overlay", style: "display:none;" }, [
            el("div", { id: "div_overlayRank", className: "div_overlayMatch" }, [
                el("div", { className: "overlayHeader" }, [
                    el("h3", { text: "Classement", style: "text-align: center;" }),
                    el("button", {
                        className: "btn_closeOverlay",
                        text: "✖",
                        onclick: () => CloseRankOverlay()
                    })
                ]),
                el("div", { id: "div_rankList" })
            ])
        ]);

        const matchesPanel = el("div", { id: "div_roundsMatches", className: "div_matches" }, [
            el("h3", { text: "LISTE DES MATCHES" }),

            el("div", { id: "div_roundContent" }, [
                el("button", { className: "btn btn_navigation", text: "<", onclick: () => PreviousRound() }),
                el("div", { id: "div_rounds" }),
                el("button", { className: "btn btn_navigation", text: ">", onclick: () => NextRound() })
            ])
        ]);

        return [scorePanel, rankOverlay, matchesPanel];
    }

    ///////////////////////////////////////////////////////////////////////////////////////////////////

    function render() {
        CreateScorePanel();
        CreateRoundsPanel();
    }

    function CreateScorePanel() {
        const panel = document.getElementById("div_scorePanel");

        panel.replaceChildren(...state.teamsList.map(team =>
            el("div", { className: "div_scoreTeam" }, [
                el("div", { className: "div_panelTeamName", text: team.name }),
                el("div", { className: "div_panelTeamStat", id: `${team.name}NbVictory`, text: team.nbVictory }),
                el("div", { className: "div_panelTeamStat", id: `${team.name}NbSetWon`, text: team.nbSetWon }),
                el("div", { className: "div_panelTeamStat", id: `${team.name}GoalAverage`, text: team.goalAverage })
            ])
        ));
    }

    function CreateRoundsPanel() {
        const container = document.getElementById("div_rounds");

        container.replaceChildren(...state.matches.map((round, index) => {
            const matchButtons = round.matches.map(match =>
                el("button", {
                    className: "btn_roundMatche",
                    text: `${match.team1.name} VS ${match.team2.name}`,
                    onclick: () => ShowMatchOverlay(round.id, match.id)
                })
            );

            return el("div", {
                id: `div_round${index + 1}`,
                className: round.id === state.currentRound ? "div_round" : "div_round hidden"
            }, [
                el("h3", { text: `Round ${round.id}` }),
                el("div", { className: "div_roundMatches" }, matchButtons)
            ]);
        }));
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

    ///////////////////////////////////////////////////////////////////////////////////////////////////

    async function CalculateRanking() {
        try {
            const { ranking } = await api("/api/ranking", {
                method: "POST",
                body: JSON.stringify({ id: tournamentId })
            });

            document.getElementById("overlayRank").style.display = "flex";

            document.getElementById("div_rankList").replaceChildren(...ranking.map(team =>
                el("div", { className: "overlayRankContent" }, [
                    el("p", { text: team.rank }),
                    el("p", { text: team.name }),
                    el("p", { text: "" })
                ])
            ));
        } catch (error) {
            showError(error);
        }
    }

    function CloseRankOverlay() {
        document.getElementById("overlayRank").style.display = "none";
        document.getElementById("div_rankList").replaceChildren();
    }

    ///////////////////////////////////////////////////////////////////////////////////////////////////

    registerTournamentType("RoundRobin", {
        description: "* Chaque équipe rencontre toutes les autres équipes.",
        usesNbGame: false,
        buildView,
        render,
        onScoreSaved: CreateScorePanel
    });
})();
