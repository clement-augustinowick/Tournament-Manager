//
// Clément Augustinowick
//

(() => {
    const UNKNOWN_TEAM = "À déterminer";
    const BYE_TEAM = "Exempt";

    const ROUND_LABELS = {
        1: "Finale",
        2: "Demi-finales",
        3: "Quarts de finale"
    };

    function roundLabel(roundIndex) {
        const remaining = state.matches.length - roundIndex;
        return ROUND_LABELS[remaining] ?? `Tour ${roundIndex + 1}`;
    }

    ///////////////////////////////////////////////////////////////////////////////////////////////////

    function buildView() {
        const panel = el("div", {id: "div_koContainer"}, [
            el("div", { id: "div_koMatches", className: "div_matches" }, [
                el("h3", { text: "TABLEAU", style: "margin-bottom: 20px;" }),

                el("p", {
                    id: "p_koWinner",
                    className: "description hidden",
                    style: "align-self: center; margin-bottom: 20px;"
                }),

                el("div", { id: "div_koRound" }, [
                    el("div", { id: "div_bracket" })
                ])
            ])
        ]);

        return [panel];
    }

    ///////////////////////////////////////////////////////////////////////////////////////////////////

    function render() {
        renderWinner();
        renderBracket();
    }

    function renderWinner() {
        const finalMatch = state.matches.at(-1)?.matches[0];
        const winner = finalMatch?.winner ?? "";

        const text = document.getElementById("p_koWinner");
        text.textContent = winner ? `🏆 Vainqueur : ${winner}` : "";
        text.classList.toggle("hidden", !winner);
    }

    function teamRow(team, match, sets) {
        let className = "ko_team";
        if (!team) className += " ko_unknown";
        else if (match.winner === team.name) className += " ko_winner";

        return el("span", { className }, [
            el("span", { text: team ? team.name : (match.bye ? BYE_TEAM : UNKNOWN_TEAM) }),
            el("span", { text: match.set.length > 0 ? sets : "" })
        ]);
    }

    function matchCard(round, match) {
        const button = el("button", {
            className: "btn_roundMatche btn_koMatch",
            onclick: () => ShowMatchOverlay(round.id, match.id)
        }, [
            teamRow(match.team1, match, match.team1Sets),
            teamRow(match.team2, match, match.team2Sets)
        ]);

        button.disabled = !match.team1 || !match.team2;

        return button;
    }

    function renderBracket() {
        const bracket = document.getElementById("div_bracket");

        bracket.replaceChildren(...state.matches.map((round, index) =>
            el("div", { className: "div_bracketRound" }, [
                el("h3", { text: roundLabel(index) }),
                el("div", { className: "div_bracketMatches" },
                    round.matches.map(match => matchCard(round, match)))
            ])
        ));
    }

    ///////////////////////////////////////////////////////////////////////////////////////////////////

    registerTournamentType("SimpleKO", {
        description: "* Les équipes s'affrontent par élimination directe : l'équipe qui perd un match est définitivement éliminée.",
        usesNbGame: false,
        buildView,
        render
    });
})();
