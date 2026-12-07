
import { randomUUID } from "node:crypto";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN_PREFIX = "test-token:";
const rows = new Map();
let counter = 0;

export async function createTournament(state, { name, sport, started_date, administrator } = {}) {
    const id = randomUUID();
    rows.set(id, {
        id,
        state: structuredClone(state),
        name,
        sport,
        started_date,
        administrator,
        created: counter++ // départage deux tournois créés le même jour
    });
    return id;
}

export async function getTournament(id) {
    if (!UUID_REGEX.test(String(id))) {
        throw new Error("Tournois introuvable!.");
    }

    const row = rows.get(id);
    if (!row) {
        throw new Error("Tournois introuvable.");
    }

    // Mêmes colonnes que le vrai db.js : state, sport, started_date, administrator.
    return {
        state: structuredClone(row.state),
        sport: row.sport,
        started_date: row.started_date,
        administrator: row.administrator
    };
}

export async function saveTournamentState(id, state) {
    const row = rows.get(id);
    if (row) row.state = structuredClone(state);
}

export async function searchTournaments({ search = "", sport = "All", date = "" } = {}) {
    const needle = search.trim().toLowerCase();

    return [...rows.values()]
        .filter(r => !needle || String(r.name ?? "").toLowerCase().includes(needle))
        .filter(r => !sport || sport === "All" || r.sport === sport)
        .filter(r => !/^\d{4}-\d{2}-\d{2}$/.test(date) || r.started_date === date)
        .sort((a, b) =>
            String(b.started_date ?? "").localeCompare(String(a.started_date ?? "")) || b.created - a.created)
        .slice(0, 50)
        .map(r => ({ id: r.id, name: r.name, sport: r.sport, started_date: r.started_date }));
}

export async function getUserFromToken(token) {
    if (!token || !String(token).startsWith(TOKEN_PREFIX)) {
        return null;
    }

    const email = String(token).slice(TOKEN_PREFIX.length);
    return email ? { id: `user-${email}`, email } : null;
}
