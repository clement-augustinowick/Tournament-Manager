// Remplaçant de back/db.js pour les tests : même API, mais les tournois sont gardés en mémoire.
// Le fixture le copie à la place de back/db.js DANS LE DOSSIER TEMPORAIRE du serveur de test :
// le vrai back/db.js n'est jamais modifié, et aucun test ne touche à Supabase.

import { randomUUID } from "node:crypto";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const rows = new Map();

export async function createTournament(state) {
    const id = randomUUID();
    rows.set(id, structuredClone(state));
    return id;
}

export async function getTournamentState(id) {
    if (!UUID_REGEX.test(String(id)) || !rows.has(id)) {
        throw new Error("Tournois introuvable.");
    }

    return structuredClone(rows.get(id));
}

export async function saveTournamentState(id, state) {
    if (rows.has(id)) rows.set(id, structuredClone(state));
}
