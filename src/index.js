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

    // Extra guard: a captives-page signup without a newsletter param must not
    // land on the insurtech list.
    const referer = request.headers.get("Referer") || "";
    try {
        const path = new URL(referer).pathname;
        if (path === "/captives" || path.startsWith("/captives/")) {
            return "captives";
        }
    } catch (err) {
        // Ignore malformed Referer values and keep the default insurtech path.
    }

    return "insurtech";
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
