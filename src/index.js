const RULES = new Set([
  "Explicit sexual material",
  "Prolonged graphic or sadistic realistic violence",
  "Sexual material involving minors",
  "Intimate images shared without consent",
  "Threats of violence, or material made to incite it",
  "This was hidden and shouldn't be",
]);

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function clean(value, max) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/report") {
      if (request.method !== "POST") {
        return json({error: "Method not allowed."}, 405);
      }

      const origin = request.headers.get("Origin");
      if (origin && origin !== url.origin) {
        return json({error: "This form can only be submitted from osp2p.com."}, 403);
      }

      const rateKey = request.headers.get("CF-Connecting-IP") || "unknown";
      const { success: withinLimit } = await env.REPORT_RATE_LIMITER.limit({ key: rateKey });
      if (!withinLimit) {
        return json({error: "Too many reports were sent from this connection. Try again in about a minute."}, 429);
      }

      let body;
      try {
        body = await request.json();
      } catch (_) {
        return json({error: "Invalid report."}, 400);
      }

      // Honeypot: real users never see or fill this field. Pretend success so
      // simple form bots do not learn how to bypass it, but send no email.
      if (clean(body.website, 200)) {
        return json({ok: true});
      }

      const kind = clean(body.kind, 32) || "manual";
      const target = clean(body.target, 500);
      const rule = clean(body.rule, 120);
      const note = clean(body.note, 2000);
      const email = clean(body.email, 320);

      if (!target) return json({error: "A post, reply or profile is required."}, 400);
      if (!RULES.has(rule)) return json({error: "Choose one report reason."}, 400);
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return json({error: "Enter a valid email address, or leave it blank."}, 400);
      }
      if (!env.REPORT_TO) {
        return json({error: "Reporting is temporarily unavailable. Email support@osp2p.com instead."}, 503);
      }

      const text = [
        "OSP content report",
        "",
        "Kind: " + kind,
        "ID / target: " + target,
        "Rule: " + rule,
        "",
        "Note:",
        note || "(none)",
        "",
        "Reporter email: " + (email || "(not provided)"),
        "Received: " + new Date().toISOString(),
      ].join("\n");

      const message = {
        from: {email: "reports@osp2p.com", name: "OSP Reports"},
        to: env.REPORT_TO,
        subject: "[OSP report] " + rule,
        text,
      };
      if (email) message.replyTo = email;

      try {
        await env.EMAIL.send(message);
      } catch (e) {
        console.error("report delivery failed", e && e.code ? e.code : "unknown");
        return json({error: "The report could not be delivered. Email support@osp2p.com instead."}, 502);
      }

      return json({ok: true});
    }

    // App links: these let Android (and later iOS) open
    // https://osp2p.com/o#<code> links in the OSP app itself (ADR 0039
    // section 4 in the OSP repository). Served here, not as static files,
    // so both come as JSON, which Apple's file name doesn't say.
    if (url.pathname === "/.well-known/assetlinks.json") {
      return appLinks(ANDROID_APP_LINKS);
    }
    if (url.pathname === "/.well-known/apple-app-site-association") {
      return appLinks(APPLE_APP_SITE_ASSOCIATION);
    }

    return env.ASSETS.fetch(request);
  },
};

// The OSP app's package and the SHA-256 of its release signing certificate,
// which every installed copy of the app carries.
const ANDROID_APP_LINKS = [
  {
    relation: ["delegate_permission/common.handle_all_urls"],
    target: {
      namespace: "android_app",
      package_name: "io.github.jayotis.osp_app",
      sha256_cert_fingerprints: [
        "82:1A:DA:F4:CB:CF:C9:46:75:1C:57:22:7A:46:9E:BB:64:6E:0D:C9:A8:E2:A2:69:C0:12:CC:34:1C:2F:60:5C",
      ],
    },
  },
];

// Ready for iOS universal links; the app doesn't claim the domain yet.
const APPLE_APP_SITE_ASSOCIATION = {
  applinks: {
    details: [
      {
        appIDs: ["38V39L4AU4.io.github.jayotis.ospApp"],
        components: [{"/": "/o", comment: "OSP codes: https://osp2p.com/o#<code>"}],
      },
    ],
  },
};

function appLinks(body) {
  return new Response(JSON.stringify(body), {
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "public, max-age=3600",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
