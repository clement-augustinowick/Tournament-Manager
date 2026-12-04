//
// Clément Augustinowick
//

import { createClient } from "@supabase/supabase-js"

const url = process.env.SUPABASE_URL
const key = process.env.SUPABASE_SECRET_KEY

if (!url || !key){
    throw new Error("Variables d'environnement Supabase manquantes.");
}

const supabase = createClient(url, key, { auth: {persistSession: false} });

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function createTournament(state, { name, sport, administrator } = {}){
    const { data, error } = await supabase
        .from("tournaments")
        .insert({ state, name, sport, administrator })
        .select("id")
        .single();

    if (error){
        throw new Error(error.message);
    }

    return data.id;
}

export async function getTournament(id){
    if (!UUID_REGEX.test(String(id))){
        throw new Error("Tournois introuvable!.")
    }

    const { data, error } = await supabase
        .from("tournaments")
        .select("state, sport, updated_at, administrator, profiles(name)")
        .eq("id", id)
        .maybeSingle()
    
    if (error){
        throw new Error(error.message);
    }

    if (!data){
        throw new Error("Tournois introuvable.");
    }

    return data;
}

export async function saveTournamentState(id, state){
    const { error } = await supabase
        .from("tournaments")
        .update({ state, updated_at: new Date().toISOString() })
        .eq("id", id)
    
    if (error){
        throw new Error(error.message);
    }
}

export async function searchTournaments({ search = "", sport = "All", date = "" } = {}){
    let query = supabase
        .from("tournaments")
        .select("id, name, sport, created_at, updated_at, profiles(name)")
        .order("updated_at", { ascending: false })
        .limit(50);

    const cleanSearch = search.trim().replace(/[\\%_]/g, "\\$&");
    if (cleanSearch){
        query = query.ilike("name", `%${cleanSearch}%`);
    }

    if (sport && sport !== "All"){
        query = query.eq("sport", sport);
    }

    if (/^\d{4}-\d{2}-\d{2}$/.test(date)){
        const start = new Date(`${date}T00:00:00.000Z`);
        const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
        query = query.gte("created_at", start.toISOString()).lt("created_at", end.toISOString());
    }

    const { data, error } = await query;

    if (error){
        throw new Error(error.message);
    }

    return data.map(t => ({
        id: t.id,
        name: t.name,
        sport: t.sport,
        createdAt: t.created_at,
        updatedAt: t.updated_at,
        administratorName: t.profiles?.name ?? "Inconnu"
    }));
}

export async function getUserFromToken(token){
    if (!token){
        return null;
    }

    const { data, error } = await supabase.auth.getUser(token);

    if (error || !data?.user){
        return null;
    }

    return data.user;
}
