//
// Clément Augustinowick
//

let supabaseClient = null;
let currentSession = null;
let authMode = "login";

function currentUser() {
    return currentSession?.user ?? null;
}

async function getAccessToken() {
    if (!supabaseClient) return null;

    const { data } = await supabaseClient.auth.getSession();
    return data.session?.access_token ?? null;
}

async function initAuth() {
    try {
        const config = await fetch("/api/config").then(r => r.json());
        supabaseClient = supabase.createClient(config.supabaseUrl, config.supabasePublishableKey);

        const { data } = await supabaseClient.auth.getSession();
        currentSession = data.session;

        supabaseClient.auth.onAuthStateChange((_event, session) => {
            currentSession = session;
            updateUserBar();
        });

        updateUserBar();
    } catch (error) {
        console.warn("Authentification indisponible :", error.message);
    }
}

function initAuthForm() {
    for (const id of ["input_authEmail", "input_authPassword"]) {
        document.getElementById(id).addEventListener("keydown", event => {
            if (event.key === "Enter") SubmitAuth();
        });
    }
}

function updateUserBar() {
    const me = currentUser();

    document.getElementById("userBarName").textContent = me ? (me.email) : "visiteur";
    document.getElementById("btn_log").textContent = me ? "Déconnexion" : "Connexion";
}

function showAuthForm() {
    setAuthMode("login");
    setAuthMessage("");
    document.getElementById("form_auth").style.display = "flex";
}

function setAuthMode(mode) {
    authMode = mode;
    const signup = mode === "signup";

    document.getElementById("authTitle").textContent = signup ? "Création de compte" : "Connexion";
    document.getElementById("btn_authSubmit").textContent = signup ? "Créer mon compte" : "Se connecter";
    document.getElementById("btn_authSwitch").textContent =
        signup ? 'Déjà un compte ?\nSe connecter' : "Pas de compte ?\nCréer un compte";
    document.getElementById("input_authPassword").autocomplete =
        signup ? "new-password" : "current-password";
}

function toggleAuth() {
    if (currentUser()) {
        LogOut();
        return;
    }

    afterAuthPage = null;
    switchPages(null, "form_auth");
}

function ToggleAuthMode() {
    setAuthMode(authMode === "login" ? "signup" : "login");
    setAuthMessage("");
}

function setAuthMessage(text, type = "error") {
    const el = document.getElementById("authMessage");
    el.textContent = text;
    el.className = type;
}

function translateAuthError(error) {
    const messages = {
        "Invalid login credentials": "Email ou mot de passe incorrect.",
        "Email not confirmed": "Confirmez d'abord votre adresse email.",
        "User already registered": "Un compte existe déjà avec cet email.",
        "Password should be at least 6 characters.": "Le mot de passe doit faire au moins 6 caractères."
    };

    return messages[error.message] ?? error.message;
}

async function SubmitAuth() {
    if (!supabaseClient) {
        setAuthMessage("Service d'authentification indisponible.");
        return;
    }

    const email = document.getElementById("input_authEmail").value.trim();
    const password = document.getElementById("input_authPassword").value;

    if (!email || !password) {
        setAuthMessage("Email et mot de passe requis.");
        return;
    }

    const button = document.getElementById("btn_authSubmit");
    button.disabled = true;
    setAuthMessage("");

    try {
        if (authMode === "signup") {
            const { data, error } = await supabaseClient.auth.signUp({
                email,
                password
            });

            if (error) throw error;

            if (!data.session) {
                setAuthMode("login");
                setAuthMessage("Compte créé ! Confirmez votre adresse email, puis connectez-vous.", "description");
                return;
            }
        } else {
            const { error } = await supabaseClient.auth.signInWithPassword({ email, password });
            if (error) throw error;
        }

        const { data } = await supabaseClient.auth.getSession();
        currentSession = data.session;
        updateUserBar();

        document.getElementById("input_authPassword").value = "";

        if (afterAuthPage) {
            const target = afterAuthPage;
            afterAuthPage = null;
            switchPages(null, target, { replace: true });
        } else {
            goBack();

            if (currentPage === "div_PLAY" && tournamentId) {
                await openTournament(tournamentId);
            }
        }
    } catch (error) {
        setAuthMessage(translateAuthError(error));
    } finally {
        button.disabled = false;
    }
}

async function LogOut() {
    const button = document.getElementById("btn_log");
    button.disabled = true;

    try {
        await supabaseClient?.auth.signOut();

        currentSession = null;
        updateUserBar();

        pageHistory = pageHistory.filter(p => !["form_addTeams", "form_selectTournamentSpec", "form_auth"].includes(p));
        saveNavigation();
        if (currentPage === "div_PLAY" && tournamentId) {
            CloseMatchOverlay();
            await openTournament(tournamentId);
            return;
        }

        if (currentPage === "form_addTeams" || currentPage === "form_selectTournamentSpec") {
            resetCreation();
            pageHistory = [];
            showPage("home");
        }
    } finally {
        button.disabled = false;
    }
}
