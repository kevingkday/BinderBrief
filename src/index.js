export default {
    async fetch(request, env, ctx) {
        const url = new URL(request.url);

        // Intercept API subscription requests
        if (url.pathname === "/api/subscribe" && request.method === "POST") {
            return await handleSubscribe(request, env);
        }

        // Fallback to serving static assets (HTML, CSS, JS, etc.)
        return env.ASSETS.fetch(request);
    }
};

const JSON_HEADERS = {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*"
};

async function handleSubscribe(request, env) {
    try {
        const body = await request.json();
        const email = body && body.email;
        const newsletter = resolveNewsletter(body, request);

        if (!email) {
            return jsonResponse({ error: "Email is required" }, 400);
        }

        // Captives is a separate list. Never fall back to the insurtech Buttondown key.
        if (newsletter === "captives") {
            return await handleCaptivesSubscribe(email, env);
        }

        // Each specialty newsletter is isolated. Never fall back to insurtech or to each other.
        if (SPECIALTY_NEWSLETTERS[newsletter]) {
            return await handleSpecialtySubscribe(email, env, newsletter);
        }

        if (newsletter !== "insurtech") {
            return jsonResponse({ error: "Unknown newsletter" }, 400);
        }

        const API_KEY = env.BUTTONDOWN_API_KEY;

        if (!API_KEY) {
            return jsonResponse({
                error: "Server configuration missing: Please set BUTTONDOWN_API_KEY in your Cloudflare dashboard."
            }, 500);
        }

        // Call the Buttondown API
        const buttondownResponse = await fetch(`https://api.buttondown.email/v1/subscribers`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Authorization": `Token ${API_KEY}`
            },
            body: JSON.stringify({
                email_address: email,
                metadata: {
                    source: "binderbrief_website"
                },
                tags: ["website"]
            })
        });

        const data = await buttondownResponse.json();

        if (buttondownResponse.ok) {
            return jsonResponse({ success: true }, 200);
        } else {
            const errorMsg = formatError(data);
            return jsonResponse({ error: errorMsg }, buttondownResponse.status);
        }
    } catch (err) {
        return jsonResponse({ error: "Internal Server Error: " + err.message }, 500);
    }
}

function resolveNewsletter(body, request) {
    const requested = String((body && (body.newsletter || body.topic)) || "")
        .trim()
        .toLowerCase();

    if (requested) {
        return requested;
    }

    // Extra guard: a specialty-page signup without a newsletter param must not
    // land on the insurtech list or on another specialty list.
    const referer = request.headers.get("Referer") || "";
    try {
        const path = new URL(referer).pathname;
        const specialty = specialtyFromPath(path);
        if (specialty) {
            return specialty;
        }
    } catch (err) {
        // Ignore malformed Referer values and keep the default insurtech path.
    }

    return "insurtech";
}

const SPECIALTY_NEWSLETTERS = {
    "directors-officers": {
        envKey: "BUTTONDOWN_DIRECTORS_OFFICERS_API_KEY",
        openingSoon: "Directors & Officers subscriptions opening soon",
        source: "binderbrief_directors_officers_website",
        tag: "directors-officers"
    },
    "errors-omissions": {
        envKey: "BUTTONDOWN_ERRORS_OMISSIONS_API_KEY",
        openingSoon: "Errors & Omissions subscriptions opening soon",
        source: "binderbrief_errors_omissions_website",
        tag: "errors-omissions"
    },
    "cyber-risk": {
        envKey: "BUTTONDOWN_CYBER_RISK_API_KEY",
        openingSoon: "Cyber Risk subscriptions opening soon",
        source: "binderbrief_cyber_risk_website",
        tag: "cyber-risk"
    }
};

function specialtyFromPath(path) {
    if (path === "/captives" || path.startsWith("/captives/")) {
        return "captives";
    }
    for (const slug of Object.keys(SPECIALTY_NEWSLETTERS)) {
        if (path === `/${slug}` || path.startsWith(`/${slug}/`)) {
            return slug;
        }
    }
    return null;
}

async function handleCaptivesSubscribe(email, env) {
    const API_KEY = env.BUTTONDOWN_CAPTIVES_API_KEY;

    // The Captives Buttondown newsletter is not configured yet. Do not subscribe
    // the address anywhere until that dedicated key is present.
    if (!API_KEY) {
        return jsonResponse({
            success: false,
            openingSoon: true,
            newsletter: "captives",
            message: "Captives subscriptions opening soon"
        }, 200);
    }

    const buttondownResponse = await fetch(`https://api.buttondown.email/v1/subscribers`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "Authorization": `Token ${API_KEY}`
        },
        body: JSON.stringify({
            email_address: email,
            metadata: {
                source: "binderbrief_captives_website",
                newsletter: "captives"
            },
            tags: ["website", "captives"]
        })
    });

    const data = await buttondownResponse.json();

    if (buttondownResponse.ok) {
        return jsonResponse({ success: true, newsletter: "captives" }, 200);
    }

    const errorMsg = formatError(data);
    return jsonResponse({ error: errorMsg }, buttondownResponse.status);
}

async function handleSpecialtySubscribe(email, env, newsletter) {
    const config = SPECIALTY_NEWSLETTERS[newsletter];
    const API_KEY = env[config.envKey];

    // The specialty Buttondown newsletter is not configured yet. Do not subscribe
    // the address anywhere until that dedicated key is present.
    if (!API_KEY) {
        return jsonResponse({
            success: false,
            openingSoon: true,
            newsletter,
            message: config.openingSoon
        }, 200);
    }

    const buttondownResponse = await fetch(`https://api.buttondown.email/v1/subscribers`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "Authorization": `Token ${API_KEY}`
        },
        body: JSON.stringify({
            email_address: email,
            metadata: {
                source: config.source,
                newsletter
            },
            tags: ["website", config.tag]
        })
    });

    const data = await buttondownResponse.json();

    if (buttondownResponse.ok) {
        return jsonResponse({ success: true, newsletter }, 200);
    }

    const errorMsg = formatError(data);
    return jsonResponse({ error: errorMsg }, buttondownResponse.status);
}

function jsonResponse(payload, status) {
    return new Response(JSON.stringify(payload), {
        status,
        headers: JSON_HEADERS
    });
}

function formatError(data) {
    if (!data) {
        return "Buttondown subscription failed";
    }
    if (typeof data === 'string') {
        return data;
    }
    if (Array.isArray(data)) {
        return data.map(item => formatError(item)).join(', ');
    }
    if (typeof data === 'object') {
        if (data.detail) return formatError(data.detail);
        if (data.message) return formatError(data.message);
        return Object.entries(data).map(([key, val]) => {
            return `${key}: ${formatError(val)}`;
        }).join('; ');
    }
    return String(data);
}
