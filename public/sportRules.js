//
// Clément Augustinowick
//

const sportRules = {
    Badminton: {
        nbGameSet: 2,
        nbSetPoint: 15,
        pointSpread: 2
    },
    TableTennis: {
        nbGameSet: 3,
        nbSetPoint: 11,
        pointSpread: 2
    },
    VolleyBall: {
        nbGameSet: 3,
        nbSetPoint: 25,
        pointSpread: 2
    }
};

function applySportRules(sport) {
    const rules = sportRules[sport];

    if (!rules) return;

    document.getElementById("input_nbGameSet").value = rules.nbGameSet;
    document.getElementById("input_nbSetPoint").value = rules.nbSetPoint;
    document.getElementById("input_pointSpread").value = rules.pointSpread;
}

document.getElementById("select_tournamentSport").addEventListener("change", function () {
    applySportRules(this.value);
});
