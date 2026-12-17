import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Tournament } from "../back/tournament.js";
import { defaultConfig, sampleTeams } from "./helpers/fixture.js";

// 1 set gagnant par défaut : un match se joue en un seul set (score 5-0 valide avec 5 points / 2 d'écart).
const koConfig = { ...defaultConfig, tournamentType: "SimpleKO", nbGameSet: 1, nbSetPoint: 5, pointSpread: 2 };

function makeKO(nbTeams = 4, config = {}) {
    const t = new Tournament();
    t.setTeams(sampleTeams(nbTeams));
    t.configure({ ...koConfig, ...config });
    return t;
}

const allMatches = t => t.matches.flatMap(r => r.matches);
const sizeFor = n => 2 ** Math.ceil(Math.log2(n));
const namesOf = match => [match.team1?.name ?? null, match.team2?.name ?? null];
const roundNames = (t, roundIndex) => t.matches[roundIndex].matches.map(namesOf);
const jsonCopy = value => JSON.parse(JSON.stringify(value));

// Recharge le tournoi comme le fait le serveur entre deux requêtes (getState -> base -> loadState).
function reload(t) {
    const copy = new Tournament();
    copy.loadState(jsonCopy(t.getState()));
    return copy;
}

// Matchs jouables : deux équipes connues, pas une exemption, pas encore terminés. Dans l'ordre des tours.
function playable(t) {
    return t.matches.flatMap(round => round.matches
        .filter(m => m.team1 && m.team2 && !m.bye && !t.checkMatchEnded(m))
        .map(match => ({ round, match })));
}

// Fait gagner le côté 1 ou 2. Avec `comeback`, le futur perdant gagne d'abord un set (match en 3 sets minimum).
function win(t, round, match, side = 1, { comeback = false } = {}) {
    const set = winnerSide => t.addSet(round.id, match.id, winnerSide === 1 ? 5 : 0, winnerSide === 1 ? 0 : 5);
    const other = side === 1 ? 2 : 1;

    if (comeback && t.tournamentInfos.nbGameSet > 1) set(other);
    for (let i = 0; i < t.tournamentInfos.nbGameSet; i++) set(side);
}

// Générateur pseudo-aléatoire reproductible (les tests ne doivent jamais être instables).
function rng(seed) {
    let x = seed;
    return () => (x = (x * 1664525 + 1013904223) % 4294967296) / 4294967296;
}

// Joue tout le tableau avec des vainqueurs aléatoires. Retourne le tournoi final (rechargé à chaque match si demandé).
function playAll(t, random, { reloadEachMatch = false, comebacks = false } = {}) {
    for (let guard = 0; guard < 1000; guard++) {
        const next = playable(t)[0];
        if (!next) return t;

        win(t, next.round, next.match, random() < 0.5 ? 1 : 2, { comeback: comebacks && random() < 0.5 });
        if (reloadEachMatch) t = reload(t);
    }
    assert.fail("le tableau ne se termine pas");
}

/* ================================================================================================ */

describe("Simple KO - ordre des têtes de série (getSeedOrder)", () => {
    const t = new Tournament();

    it("exemples connus", () => {
        assert.deepEqual(t.getSeedOrder(2), [1, 2]);
        assert.deepEqual(t.getSeedOrder(4), [1, 4, 2, 3]);
        assert.deepEqual(t.getSeedOrder(8), [1, 8, 4, 5, 2, 7, 3, 6]);
        assert.deepEqual(t.getSeedOrder(16), [1, 16, 8, 9, 4, 13, 5, 12, 2, 15, 7, 10, 3, 14, 6, 11]);
    });

    for (const size of [2, 4, 8, 16, 32, 64]) {
        describe(`tableau de ${size}`, () => {
            const order = t.getSeedOrder(size);

            it("contient chaque tête de série exactement une fois", () => {
                assert.deepEqual([...order].sort((a, b) => a - b), Array.from({ length: size }, (_, i) => i + 1));
            });

            it("chaque match du 1er tour oppose la tête de série s à la tête de série size+1-s", () => {
                for (let i = 0; i < size; i += 2) {
                    assert.equal(order[i] + order[i + 1], size + 1, `match ${i / 2}`);
                    assert.ok(order[i] < order[i + 1], "la meilleure tête de série est en premier");
                }
            });

            if (size >= 4) {
                it("les têtes de série 1 et 2 sont dans des moitiés opposées (finale seulement)", () => {
                    const half = i => Math.floor(order.indexOf(i) / (size / 2));
                    assert.notEqual(half(1), half(2));
                });
            }

            if (size >= 8) {
                it("les 4 meilleures têtes de série sont dans 4 quarts de tableau différents", () => {
                    const quarter = i => Math.floor(order.indexOf(i) / (size / 4));
                    assert.equal(new Set([1, 2, 3, 4].map(quarter)).size, 4);
                });
            }
        });
    }
});

describe("Simple KO - configuration", () => {
    it("est un type de tournoi implémenté", () => {
        const t = makeKO(4);
        assert.equal(t.tournamentInfos.tournamentType, "SimpleKO");
        assert.ok(t.matches.length > 0);
    });

    it("retourne l'état avec le tableau généré", () => {
        const t = new Tournament();
        t.setTeams(sampleTeams(4));
        const state = t.configure(koConfig);
        assert.equal(state.matches.length, 2);
    });

    it("reconfigurer régénère un tableau neuf et remet les statistiques à zéro", () => {
        const t = makeKO(4);
        const { round, match } = playable(t)[0];
        win(t, round, match, 1);
        assert.ok(t.teamsList.some(x => x.nbVictory > 0));

        t.configure(koConfig);
        assert.ok(t.teamsList.every(x => x.nbVictory === 0 && x.nbSetWon === 0 && x.goalAverage === 0));
        assert.ok(allMatches(t).every(m => m.set.length === 0));
        assert.deepEqual(roundNames(t, 1), [[null, null]]);
        assert.equal(t.currentRound, 1);
    });

    it("passer du Simple KO au Round Robin remplace complètement les matchs (et inversement)", () => {
        const t = makeKO(4);
        t.configure({ ...defaultConfig, tournamentType: "RoundRobin" });
        assert.equal(t.matches.length, 3);
        assert.ok(allMatches(t).every(m => !m.bye && m.team1 && m.team2));

        t.configure(koConfig);
        assert.equal(t.matches.length, 2);
        assert.equal(t.tournamentInfos.tournamentType, "SimpleKO");
    });

    it("des paramètres invalides sont refusés sans toucher au tableau existant", () => {
        const t = makeKO(4);
        const before = JSON.stringify(t.getState());
        assert.throws(() => t.configure({ ...koConfig, nbSetPoint: 0 }), /supérieurs à 0/);
        assert.throws(() => t.configure({ ...koConfig, nbSetPoint: 3, pointSpread: 5 }), /écart ne peut pas dépasser/);
        assert.equal(JSON.stringify(t.getState()), before);
    });
});

describe("Simple KO - génération du tableau", () => {
    for (let n = 3; n <= 17; n++) {
        describe(`${n} équipes`, () => {
            const t = makeKO(n);
            const size = sizeFor(n);
            const roundCount = Math.log2(size);
            const byes = size - n;
            const firstRound = t.matches[0].matches;

            it(`génère ${roundCount} tours (tableau de ${size})`, () => {
                assert.equal(t.matches.length, roundCount);
            });

            it("chaque tour a deux fois moins de matchs que le précédent, jusqu'à la finale", () => {
                assert.deepEqual(
                    t.matches.map(r => r.matches.length),
                    Array.from({ length: roundCount }, (_, i) => size / 2 ** (i + 1))
                );
                assert.equal(t.matches.at(-1).matches.length, 1);
            });

            it(`génère ${size - 1} matchs au total, avec des ids uniques et consécutifs à partir de 1`, () => {
                assert.deepEqual(allMatches(t).map(m => m.id), Array.from({ length: size - 1 }, (_, i) => i + 1));
            });

            it("les tours sont numérotés 1..k", () => {
                assert.deepEqual(t.matches.map(r => r.id), t.matches.map((_, i) => i + 1));
            });

            it("chaque équipe apparaît exactement une fois au 1er tour", () => {
                const numbers = firstRound.flatMap(m => [m.team1, m.team2]).filter(Boolean).map(x => x.teamNumber);
                assert.deepEqual(numbers.sort((a, b) => a - b), Array.from({ length: n }, (_, i) => i + 1));
            });

            it(`compte ${byes} exemption(s), chacune avec une seule équipe et le drapeau bye`, () => {
                const byeMatches = firstRound.filter(m => m.bye);
                assert.equal(byeMatches.length, byes);
                for (const m of byeMatches) {
                    assert.equal(m.bye, true);
                    assert.equal([m.team1, m.team2].filter(Boolean).length, 1, `match ${m.id}`);
                }
            });

            it("les autres matchs du 1er tour opposent deux équipes différentes, sans drapeau bye", () => {
                for (const m of firstRound.filter(m => !m.bye)) {
                    assert.ok(m.team1 && m.team2, `match ${m.id}`);
                    assert.notEqual(m.team1.teamNumber, m.team2.teamNumber);
                    assert.equal(m.bye, undefined);
                }
            });

            it("les exemptions vont aux meilleures têtes de série (les premières équipes saisies)", () => {
                const exempt = firstRound.filter(m => m.bye).map(m => (m.team1 ?? m.team2).teamNumber);
                assert.deepEqual(exempt.sort((a, b) => a - b), Array.from({ length: byes }, (_, i) => i + 1));
            });

            it("une équipe exemptée est déjà placée au bon endroit du tour 2", () => {
                if (roundCount < 2) return;
                firstRound.forEach((m, i) => {
                    if (!m.bye) return;
                    const exempt = m.team1 ?? m.team2;
                    const target = t.matches[1].matches[Math.floor(i / 2)][i % 2 === 0 ? "team1" : "team2"];
                    assert.equal(target?.teamNumber, exempt.teamNumber, `match ${m.id}`);
                });
            });

            it("aucune autre équipe n'est connue avant le début : le reste du tableau est vide", () => {
                const known = t.matches.slice(1).flatMap(r => r.matches.flatMap(m => [m.team1, m.team2])).filter(Boolean);
                assert.equal(known.length, byes);
            });

            it("aucun match n'a de set au départ, et seul le 1er tour contient des exemptions", () => {
                assert.ok(allMatches(t).every(m => m.set.length === 0));
                assert.ok(t.matches.slice(1).every(r => r.matches.every(m => m.bye === undefined)));
            });

            it("les équipes placées dans le tableau sont réduites à leur nom et leur numéro", () => {
                const placed = allMatches(t).flatMap(m => [m.team1, m.team2]).filter(Boolean);
                for (const team of placed) {
                    assert.deepEqual(Object.keys(team).sort(), ["name", "teamNumber"]);
                }
            });

            it("les statistiques des équipes restent à zéro", () => {
                assert.ok(t.teamsList.every(x => x.nbVictory === 0 && x.nbSetWon === 0 && x.goalAverage === 0));
            });
        });
    }

    describe("exemples concrets (équipes A, B, C...)", () => {
        it("4 équipes : A-D et B-C, puis la finale", () => {
            const t = makeKO(4);
            assert.deepEqual(roundNames(t, 0), [["A", "D"], ["B", "C"]]);
            assert.deepEqual(roundNames(t, 1), [[null, null]]);
        });

        it("8 équipes : 1-8, 4-5, 2-7, 3-6", () => {
            const t = makeKO(8);
            assert.deepEqual(roundNames(t, 0), [["A", "H"], ["D", "E"], ["B", "G"], ["C", "F"]]);
            assert.deepEqual(roundNames(t, 1), [[null, null], [null, null]]);
        });

        it("3 équipes : A est exemptée et rejoint déjà la finale", () => {
            const t = makeKO(3);
            assert.deepEqual(roundNames(t, 0), [["A", null], ["B", "C"]]);
            assert.equal(t.matches[0].matches[0].bye, true);
            assert.deepEqual(roundNames(t, 1), [["A", null]]);
        });

        it("5 équipes : 3 exemptions, et B-C déjà jouable au tour 2", () => {
            const t = makeKO(5);
            assert.deepEqual(roundNames(t, 0), [["A", null], ["D", "E"], ["B", null], ["C", null]]);
            assert.deepEqual(roundNames(t, 1), [["A", null], ["B", "C"]]);
            assert.deepEqual(roundNames(t, 2), [[null, null]]);
            assert.deepEqual(playable(t).map(x => namesOf(x.match)), [["D", "E"], ["B", "C"]]);
        });
    });

    it("ne modifie pas la liste des équipes saisies", () => {
        const t = makeKO(5);
        assert.deepEqual(t.teamsList.map(x => x.name), ["A", "B", "C", "D", "E"]);
        assert.deepEqual(t.teamsList.map(x => x.teamNumber), [1, 2, 3, 4, 5]);
    });

    it("les numéros d'équipes personnalisés servent d'identifiants dans le tableau", () => {
        const t = new Tournament();
        t.setTeams([{ name: "A", teamNumber: 10 }, { name: "B", teamNumber: 20 }, { name: "C", teamNumber: 30 }, { name: "D", teamNumber: 40 }]);
        t.configure(koConfig);
        assert.deepEqual(t.matches[0].matches.map(m => [m.team1.teamNumber, m.team2.teamNumber]), [[10, 40], [20, 30]]);
        const { round, match } = playable(t)[0];
        win(t, round, match, 1);
        assert.equal(t.matches[1].matches[0].team1.teamNumber, 10);
        assert.equal(t.teamsList.find(x => x.teamNumber === 10).nbVictory, 1);
    });

    it("les matchs ne partagent pas leur tableau de sets", () => {
        const t = makeKO(4);
        const [m1, m2] = allMatches(t);
        m1.set.push({ score1: 1, score2: 0 });
        assert.deepEqual(m2.set, []);
    });
});

describe("Simple KO - addSet() : matchs qui ne peuvent pas être joués", () => {
    it("refuse un score sur une exemption, sans rien modifier", () => {
        const t = makeKO(3);
        const bye = t.matches[0].matches[0];
        const before = JSON.stringify(t.getState());
        assert.throws(() => t.addSet(1, bye.id, 5, 0), /exemptée.*rien à jouer/);
        assert.equal(JSON.stringify(t.getState()), before);
    });

    it("refuse un score sur un match dont les équipes ne sont pas connues", () => {
        const t = makeKO(4);
        const final = t.matches[1].matches[0];
        const before = JSON.stringify(t.getState());
        assert.throws(() => t.addSet(2, final.id, 5, 0), /ne peut pas encore être joué/);
        assert.equal(JSON.stringify(t.getState()), before);
    });

    it("refuse un score sur un match dont une seule équipe est connue", () => {
        const t = makeKO(5);
        const semi = t.matches[1].matches[0]; // A contre le vainqueur de D-E
        assert.deepEqual(namesOf(semi), ["A", null]);
        assert.throws(() => t.addSet(2, semi.id, 5, 0), /ne peut pas encore être joué/);
        assert.equal(semi.set.length, 0);
    });

    it("la finale ne peut pas être jouée tant que les deux demi-finales ne sont pas terminées", () => {
        const t = makeKO(4);
        const [m1, m2] = t.matches[0].matches;
        const final = t.matches[1].matches[0];

        win(t, t.matches[0], m1, 1);
        assert.throws(() => t.addSet(2, final.id, 5, 0), /ne peut pas encore être joué/);

        win(t, t.matches[0], m2, 1);
        assert.doesNotThrow(() => t.addSet(2, final.id, 5, 0));
    });

    it("un match terminé n'accepte plus de set, et le vainqueur déjà avancé n'est pas modifié", () => {
        const t = makeKO(4);
        const [m1] = t.matches[0].matches;
        win(t, t.matches[0], m1, 1);
        const before = JSON.stringify(t.getState());

        assert.throws(() => t.addSet(1, m1.id, 0, 5), /a déjà remporté le match/);
        assert.equal(JSON.stringify(t.getState()), before);
        assert.equal(t.matches[1].matches[0].team1.name, "A");
    });
});

describe("Simple KO - progression des vainqueurs", () => {
    it("le vainqueur du match n°0 prend la place 1 du match suivant, celui du match n°1 la place 2", () => {
        const t = makeKO(4);
        const [m1, m2] = t.matches[0].matches;

        win(t, t.matches[0], m1, 1); // A bat D
        assert.deepEqual(namesOf(t.matches[1].matches[0]), ["A", null]);

        win(t, t.matches[0], m2, 2); // C bat B
        assert.deepEqual(namesOf(t.matches[1].matches[0]), ["A", "C"]);
    });

    it("le vainqueur peut être l'équipe 2 d'un match (la place dans le tableau ne dépend pas du camp)", () => {
        const t = makeKO(4);
        win(t, t.matches[0], t.matches[0].matches[0], 2); // D bat A
        assert.deepEqual(namesOf(t.matches[1].matches[0]), ["D", null]);
    });

    it("le perdant n'avance pas", () => {
        const t = makeKO(4);
        win(t, t.matches[0], t.matches[0].matches[0], 1);
        const names = t.matches[1].matches.flatMap(namesOf);
        assert.ok(!names.includes("D"));
    });

    it("8 équipes : 4 matchs alimentent 2 demi-finales puis la finale, dans le bon ordre", () => {
        const t = makeKO(8);
        // A-H, D-E, B-G, C-F : on fait gagner le camp 1 partout
        for (const m of t.matches[0].matches) win(t, t.matches[0], m, 1);
        assert.deepEqual(roundNames(t, 1), [["A", "D"], ["B", "C"]]);

        for (const m of t.matches[1].matches) win(t, t.matches[1], m, 1);
        assert.deepEqual(roundNames(t, 2), [["A", "B"]]);
    });

    it("un tournoi de 3 équipes : l'équipe exemptée joue directement la finale", () => {
        const t = makeKO(3);
        const bc = t.matches[0].matches[1];
        win(t, t.matches[0], bc, 2); // C bat B
        assert.deepEqual(namesOf(t.matches[1].matches[0]), ["A", "C"]);
        assert.deepEqual(playable(t).map(x => namesOf(x.match)), [["A", "C"]]);
    });

    it("le vainqueur n'avance qu'à la fin du match, pas après le premier set (2 sets gagnants)", () => {
        const t = makeKO(4, { nbGameSet: 2 });
        const m = t.matches[0].matches[0];

        t.addSet(1, m.id, 5, 0);
        assert.deepEqual(namesOf(t.matches[1].matches[0]), [null, null]);

        t.addSet(1, m.id, 5, 0);
        assert.deepEqual(namesOf(t.matches[1].matches[0]), ["A", null]);
    });

    it("remontada : c'est l'équipe qui a fini devant qui avance", () => {
        const t = makeKO(4, { nbGameSet: 2 });
        const m = t.matches[0].matches[0]; // A - D
        t.addSet(1, m.id, 5, 0); // A prend le set 1
        t.addSet(1, m.id, 0, 5); // D égalise
        assert.deepEqual(namesOf(t.matches[1].matches[0]), [null, null]);
        t.addSet(1, m.id, 0, 5); // D prend le match
        assert.deepEqual(namesOf(t.matches[1].matches[0]), ["D", null]);
    });

    it("la finale terminée n'alimente aucun match (pas d'erreur)", () => {
        const t = makeKO(4);
        for (const { round, match } of [0, 1].map(i => ({ round: t.matches[0], match: t.matches[0].matches[i] }))) win(t, round, match, 1);
        assert.doesNotThrow(() => win(t, t.matches[1], t.matches[1].matches[0], 1));
        assert.equal(t.matches.length, 2);
    });

    it("l'équipe placée dans le tableau n'embarque pas de statistiques", () => {
        const t = makeKO(4);
        win(t, t.matches[0], t.matches[0].matches[0], 1);
        assert.deepEqual(Object.keys(t.matches[1].matches[0].team1).sort(), ["name", "teamNumber"]);
    });

    it("met à jour le round courant avec le round du set enregistré", () => {
        const t = makeKO(4);
        for (const m of t.matches[0].matches) win(t, t.matches[0], m, 1);
        assert.equal(t.currentRound, 1);
        win(t, t.matches[1], t.matches[1].matches[0], 1);
        assert.equal(t.currentRound, 2);
    });
});

describe("Simple KO - statistiques", () => {
    it("une victoire par match gagné, les exemptions ne comptent pas", () => {
        const t = makeKO(3);
        win(t, t.matches[0], t.matches[0].matches[1], 1); // B bat C
        assert.equal(t.teamsList.find(x => x.name === "A").nbVictory, 0); // exemptée
        assert.equal(t.teamsList.find(x => x.name === "B").nbVictory, 1);
    });

    it("sets gagnés et goal average sont comptés comme dans les autres types", () => {
        const t = makeKO(4, { nbGameSet: 2 });
        const m = t.matches[0].matches[0]; // A - D
        t.addSet(1, m.id, 5, 1);
        t.addSet(1, m.id, 6, 4);
        const a = t.teamsList.find(x => x.name === "A");
        const d = t.teamsList.find(x => x.name === "D");
        assert.deepEqual([a.nbVictory, a.nbSetWon, a.goalAverage], [1, 2, 6]);
        assert.deepEqual([d.nbVictory, d.nbSetWon, d.goalAverage], [0, 0, -6]);
    });

    it("getRanking() fonctionne sur un tableau (toutes les équipes, rangs croissants)", () => {
        const t = makeKO(5);
        const ranking = t.getRanking();
        assert.equal(ranking.length, 5);
        assert.ok(ranking.every(x => Number.isInteger(x.rank) && x.rank >= 1));
    });
});

describe("Simple KO - getState() et checkMatchEnded()", () => {
    it("une exemption est considérée comme gagnée par l'équipe présente, quel que soit son côté", () => {
        const t = makeKO(4);
        assert.equal(t.checkMatchEnded({ bye: true, team1: { name: "X" }, team2: null, set: [] }), "X");
        assert.equal(t.checkMatchEnded({ bye: true, team1: null, team2: { name: "Y" }, set: [] }), "Y");
    });

    it("un match sans équipe connue n'est jamais terminé (et ne plante pas)", () => {
        const t = makeKO(4);
        assert.equal(t.checkMatchEnded(t.matches[1].matches[0]), "");
    });

    it("getState() donne le vainqueur d'une exemption dès le départ, et rien pour les matchs à venir", () => {
        const t = makeKO(5);
        const state = t.getState();
        assert.deepEqual(state.matches[0].matches.map(m => m.winner), ["A", "", "B", "C"]);
        assert.ok(state.matches[1].matches.every(m => m.winner === ""));
        assert.ok(state.matches[2].matches.every(m => m.winner === ""));
    });

    it("getState() expose sets gagnés et vainqueur de chaque match", () => {
        const t = makeKO(4, { nbGameSet: 2 });
        const m = t.matches[0].matches[0];
        t.addSet(1, m.id, 5, 0);
        t.addSet(1, m.id, 0, 5);

        let shown = t.getState().matches[0].matches[0];
        assert.deepEqual([shown.team1Sets, shown.team2Sets, shown.winner], [1, 1, ""]);

        t.addSet(1, m.id, 5, 0);
        shown = t.getState().matches[0].matches[0];
        assert.deepEqual([shown.team1Sets, shown.team2Sets, shown.winner], [2, 1, "A"]);
    });

    it("la finale terminée désigne le champion dans getState()", () => {
        const t = makeKO(4);
        for (const m of t.matches[0].matches) win(t, t.matches[0], m, 1);
        win(t, t.matches[1], t.matches[1].matches[0], 2); // B bat A
        assert.equal(t.getState().matches.at(-1).matches[0].winner, "B");
    });
});

describe("Simple KO - sauvegarde et rechargement (loadState)", () => {
    for (let n = 3; n <= 17; n++) {
        it(`un tableau de ${n} équipes tout juste créé est rechargeable à l'identique`, () => {
            const t = makeKO(n);
            const copy = new Tournament();
            assert.deepEqual(copy.loadState(jsonCopy(t.getState())), t.getState());
        });
    }

    it("conserve le drapeau bye et les emplacements encore vides", () => {
        const t = reload(makeKO(5));
        assert.equal(t.matches[0].matches[0].bye, true);
        assert.equal(t.matches[0].matches[1].bye, undefined);
        assert.deepEqual(roundNames(t, 1), [["A", null], ["B", "C"]]);
        assert.deepEqual(roundNames(t, 2), [[null, null]]);
    });

    it("on peut continuer à jouer après un rechargement", () => {
        let t = makeKO(4);
        win(t, t.matches[0], t.matches[0].matches[0], 1);
        t = reload(t);
        win(t, t.matches[0], t.matches[0].matches[1], 1);
        assert.deepEqual(namesOf(t.matches[1].matches[0]), ["A", "B"]);
    });

    describe("fichiers corrompus", () => {
        const base = () => jsonCopy(makeKO(5).getState());

        it("accepte des équipes null dans un tableau Simple KO", () => {
            assert.doesNotThrow(() => new Tournament().loadState(base()));
        });

        it("refuse des sets dans un match dont les équipes ne sont pas connues", () => {
            const data = base();
            data.matches[2].matches[0].set = [{ score1: 5, score2: 0 }];
            assert.throws(() => new Tournament().loadState(data), /Fichier de tournoi invalide.*sets.*pas toutes connues/);
        });

        it("refuse un match dont une seule équipe est connue mais qui contient des sets", () => {
            const data = base();
            data.matches[1].matches[0].set = [{ score1: 5, score2: 0 }];
            assert.throws(() => new Tournament().loadState(data), /Fichier de tournoi invalide/);
        });

        it("refuse toujours une équipe de match inconnue (numéro absent de la liste)", () => {
            const data = base();
            data.matches[1].matches[1].team1.teamNumber = 999;
            assert.throws(() => new Tournament().loadState(data), /équipe \(team1\) inconnue/);
        });

        it("refuse toujours une équipe qui joue contre elle-même", () => {
            const data = base();
            data.matches[1].matches[1].team2 = { ...data.matches[1].matches[1].team1 };
            assert.throws(() => new Tournament().loadState(data), /contre elle-même|elle-même/);
        });

        it("refuse un équipe undefined (champ supprimé) même en Simple KO : seul null signifie « pas encore connue »", () => {
            const data = base();
            delete data.matches[1].matches[0].team2;
            assert.throws(() => new Tournament().loadState(data), /Fichier de tournoi invalide/);
        });

        it("un chargement refusé ne modifie pas le tournoi en cours", () => {
            const t = makeKO(4);
            const before = JSON.stringify(t.getState());
            const data = base();
            data.matches[2].matches[0].set = [{ score1: 5, score2: 0 }];
            assert.throws(() => t.loadState(data));
            assert.equal(JSON.stringify(t.getState()), before);
        });

        it("les valeurs affichées (sets gagnés, vainqueur) sont recalculées, pas crues sur parole", () => {
            const data = base();
            data.matches[0].matches[1].winner = "TRICHE";
            data.matches[0].matches[1].team1Sets = 99;
            const t = new Tournament();
            t.loadState(data);
            const shown = t.getState().matches[0].matches[1];
            assert.deepEqual([shown.team1Sets, shown.team2Sets, shown.winner], [0, 0, ""]);
        });
    });
});

describe("Simple KO - tournois complets simulés", () => {
    for (let n = 3; n <= 17; n++) {
        describe(`${n} équipes`, () => {
            // Un résultat différent par taille de tableau, mais toujours le même d'une exécution à l'autre.
            const final = playAll(makeKO(n), rng(1000 + n), { reloadEachMatch: true });
            const state = final.getState();
            const realMatches = state.matches.flatMap(r => r.matches).filter(m => !m.bye);

            it(`se termine après exactement ${n - 1} matchs joués (n - 1 éliminations)`, () => {
                assert.equal(realMatches.length, n - 1);
                assert.ok(realMatches.every(m => m.winner !== ""));
                assert.equal(playable(final).length, 0);
            });

            it("désigne un champion, vainqueur de la finale", () => {
                const champion = state.matches.at(-1).matches[0].winner;
                assert.ok(state.teamsList.some(x => x.name === champion), String(champion));
            });

            it("toutes les équipes sauf le champion perdent exactement un match, le champion aucun", () => {
                const champion = state.matches.at(-1).matches[0].winner;
                const losses = new Map(state.teamsList.map(x => [x.name, 0]));
                for (const m of realMatches) {
                    const loser = m.winner === m.team1.name ? m.team2.name : m.team1.name;
                    losses.set(loser, losses.get(loser) + 1);
                }
                for (const [name, count] of losses) {
                    assert.equal(count, name === champion ? 0 : 1, name);
                }
            });

            it("le vainqueur d'un match joue ensuite le match prévu dans le tableau", () => {
                state.matches.slice(0, -1).forEach((round, r) => round.matches.forEach((m, i) => {
                    const next = state.matches[r + 1].matches[Math.floor(i / 2)];
                    const slot = i % 2 === 0 ? next.team1 : next.team2;
                    assert.equal(slot.name, m.winner, `tour ${r + 1}, match ${m.id}`);
                }));
            });

            it("les victoires comptées valent n - 1 au total, et les goal average s'annulent", () => {
                assert.equal(state.teamsList.reduce((sum, x) => sum + x.nbVictory, 0), n - 1);
                assert.equal(state.teamsList.reduce((sum, x) => sum + x.goalAverage, 0), 0);
            });

            it("le tableau final est rechargeable", () => {
                assert.doesNotThrow(() => reload(final));
            });
        });
    }

    it("fonctionne aussi en 2 sets gagnants avec des remontadas", () => {
        for (const n of [3, 4, 5, 6, 7, 8, 11, 16]) {
            const t = playAll(makeKO(n, { nbGameSet: 2 }), rng(77 + n), { reloadEachMatch: true, comebacks: true });
            const state = t.getState();
            const real = state.matches.flatMap(r => r.matches).filter(m => !m.bye);
            assert.equal(real.length, n - 1, `n=${n}`);
            assert.ok(real.every(m => m.winner), `n=${n}`);
            assert.ok(real.every(m => Math.max(m.team1Sets, m.team2Sets) === 2), `n=${n}`);
            assert.ok(state.matches.at(-1).matches[0].winner, `n=${n}`);
        }
    });

    it("les tournois ne s'influencent pas entre eux", () => {
        const a = makeKO(4);
        const b = makeKO(4);
        win(a, a.matches[0], a.matches[0].matches[0], 1);
        assert.deepEqual(roundNames(b, 1), [[null, null]]);
        assert.ok(b.teamsList.every(x => x.nbVictory === 0));
    });
});
