/*
 * Performance-path regression tests for default-dynamic.js.
 *
 * 1. Highlight recolour must NEVER wait on the album-info GraphQL request.
 *    (The old songchange() did `await getAlbumInfo(album_uri)` before calling
 *    pickCoverColor(), so every track change sat on a network round-trip
 *    before the theme colour moved — the dominant perceived latency.)
 * 2. Album info is cached per album: one request for a whole album.
 * 3. Applying an unchanged palette / mode writes ZERO CSS vars.
 * 4. Applying a palette twice inside a frame dedupes equal var writes.
 * 5. One cover decode feeds both the CSS background and the warp canvas,
 *    and cached covers are reused from cache (no re-encode, no re-download).
 * 6. The Kawarp render loop is throttled to ~30fps and stops when the window
 *    is hidden, then resumes.
 *
 * Run with: node tests/perf-paths.test.js
 */
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const SOURCE = path.join(__dirname, "..", "default-dynamic.js");
let source = fs.readFileSync(SOURCE, "utf8");
// The ESM import cannot run in a vm; the real code catches this.
source = source.replace(/await import\(["']https:\/\/cdn\.jsdelivr\.net\/npm\/@kawarp\/core\/\+esm["']\);/, '(() => { throw new Error("mock: dynamic import disabled in test"); })();');
const HOOK_ANCHOR = 'Spicetify.Player.addEventListener("songchange", songchange);';
if (!source.includes(HOOK_ANCHOR)) throw new Error("test harness: hook anchor missing");
source = source.replace(
    HOOK_ANCHOR,
    `window.__hooks = {
        songchange,
        updateColors,
        toggleDark,
        queueThemeVar,
        coverToDataURL,
        __kawarpSyncAnimation,
        textColor: () => textColor
    };
    ${HOOK_ANCHOR}`
);

function makeEl() {
    return {
        id: "",
        innerHTML: "",
        textContent: "",
        width: 0,
        height: 0,
        style: {
            props: Object.create(null),
            writes: 0,
            setProperty(k, v) {
                this.writes++;
                this.props[k] = String(v);
            },
            getPropertyValue(k) {
                return Object.prototype.hasOwnProperty.call(this.props, k) ? this.props[k] : "";
            }
        },
        dataset: {},
        classList: { add() {}, remove() {}, contains: () => false },
        setAttribute() {},
        getAttribute: () => null,
        append() {},
        appendChild() {},
        insertBefore() {},
        addEventListener() {},
        closest: () => null,
        querySelectorAll: () => [],
        querySelector: () => null,
        get firstChild() {
            return null;
        },
        get children() {
            return [];
        },
        get parentElement() {
            return null;
        }
    };
}

function buildContext(opts = {}) {
    const rafQueue = [];
    let rafSeq = 0;
    const canceled = new Set();
    const timers = [];
    const images = [];
    const fed = [];
    const counters = { drawImage: 0, toDataURL: 0 };
    const root = makeEl();
    const state = {};
    const fetchCalls = [];

    const canvas = makeEl();
    canvas.id = "dynamic-bg-canvas";
    canvas.width = 0;
    canvas.height = 0;

    const docListeners = {};
    const document = {
        documentElement: root,
        body: makeEl(),
        hidden: false,
        getElementById(id) {
            return id === "dynamic-bg-canvas" ? canvas : null;
        },
        querySelector: () => null,
        querySelectorAll: () => [],
        createElement(tag) {
            const el = makeEl();
            if (tag === "canvas") {
                el.getContext = () => ({
                    drawImage() {
                        counters.drawImage++;
                    }
                });
                el.toDataURL = () => {
                    counters.toDataURL++;
                    return "data:image/jpeg;base64,MOCKTHUMB";
                };
            }
            return el;
        },
        addEventListener(ev, fn) {
            (docListeners[ev] = docListeners[ev] || []).push(fn);
        }
    };

    const computed = {
        "--spice-main": opts.light ? "#FFFFFF" : "#0A0A0A",
        "--spice-dark": opts.light ? "#000000" : "#010101",
        "--is_light": opts.light ? "1" : "0",
        "--spice-animation": opts.animate === false ? "#000000" : "#000001",
        "--image_url": ""
    };
    const getComputedStyle = () => ({
        getPropertyValue(name) {
            return computed[name] !== undefined ? computed[name] : "";
        }
    });

    const window = {
        innerWidth: 1280,
        innerHeight: 720,
        devicePixelRatio: 1,
        requestAnimationFrame(cb) {
            rafQueue.push({ id: ++rafSeq, cb });
            return rafSeq;
        },
        cancelAnimationFrame(id) {
            canceled.add(id);
        },
        addEventListener() {}
    };

    class ImageMock {
        constructor() {
            this.crossOrigin = null;
            this.src = "";
            this.naturalWidth = 300;
            this.naturalHeight = 300;
            this.complete = true;
            images.push(this);
        }
    }

    const Spicetify = {
        Platform: {
            PlayerAPI: { _state: state },
            AuthorizationAPI: { getState: () => ({ token: { accessToken: "x" } }) },
            version: "1.3.9",
            PlatformData: { client_version_triple: "1.3.9", app_platform: "web", os_name: "windows" }
        },
        Player: { data: state, addEventListener() {} },
        Config: {},
        showNotification() {},
        Tippy() {},
        TippyProps: {},
        GraphQL: undefined,
        colorExtractor: opts.colorExtractor === undefined ? async () => ({ VIBRANT: "#3B5BDB" }) : opts.colorExtractor
    };

    const fetch = (url) => {
        fetchCalls.push(String(url));
        if (String(url).includes("api-partner.spotify.com")) {
            return new Promise(() => {}); // album GraphQL never resolves in this test
        }
        return Promise.resolve({ json: async () => ({}) });
    };

    const sandbox = {
        window,
        document,
        getComputedStyle,
        Spicetify,
        Vibrant: undefined,
        Image: ImageMock,
        fetch,
        setTimeout: (fn, ms) => {
            timers.push({ fn, ms });
            return timers.length;
        },
        clearTimeout: () => {},
        performance: { now: () => 0 },
        console: { log: console.log, error: console.error, warn: () => {} },
        Event: class {},
        encodeURI,
        Date,
        Math,
        Map,
        JSON,
        Number,
        String,
        Object,
        Array,
        isNaN,
        parseInt,
        Promise
    };
    sandbox.globalThis = sandbox;
    const context = vm.createContext(sandbox);
    vm.runInContext(source, context, { filename: "default-dynamic.js" });

    function flushRaf(now = 1000) {
        const q = rafQueue.splice(0, rafQueue.length);
        for (const { id, cb } of q) if (!canceled.has(id)) cb(now);
    }
    function tickRaf(now) {
        flushRaf(now);
    }

    return {
        context,
        window,
        document,
        root,
        state,
        canvas,
        images,
        fed,
        counters,
        fetchCalls,
        rafQueue,
        hooks: window.__hooks,
        flushRaf,
        tickRaf
    };
}

function assert(cond, msg) {
    if (!cond) {
        console.error("FAIL: " + msg);
        process.exitCode = 1;
        return false;
    }
    console.log("PASS: " + msg);
    return true;
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

(async () => {
    // --- 1 + 2: recolour is decoupled from the album GraphQL request ---------
    {
        const h = buildContext();
        h.flushRaf(); // settle the initial theme flush
        h.state.item = {
            uri: "spotify:track:t1",
            type: "track",
            provider: "context",
            metadata: {
                album_uri: "spotify:album:a1",
                album_title: "Album One",
                image_xlarge_url: "https://i.scdn.co/image/cover1",
                image_url: "spotify:image:cover1"
            }
        };
        const outcome = await Promise.race([h.hooks.songchange().then(() => "settled"), new Promise((resolve) => setTimeout(() => resolve("blocked"), 200))]);
        assert(outcome === "settled", "songchange() settles without waiting for album info");
        await tick();
        assert(h.hooks.textColor() === "#3B5BDB", "highlight colour updates while album info is still pending");
        const apiCalls = () => h.fetchCalls.filter((u) => u.includes("api-partner.spotify.com")).length;
        assert(apiCalls() === 1, "first track requests album info once");

        h.state.item = {
            uri: "spotify:track:t2",
            type: "track",
            provider: "context",
            metadata: {
                album_uri: "spotify:album:a1",
                album_title: "Album One",
                image_xlarge_url: "https://i.scdn.co/image/cover1",
                image_url: "spotify:image:cover1"
            }
        };
        await h.hooks.songchange();
        await tick();
        assert(apiCalls() === 1, "second track on the same album hits the album-info cache (no 2nd request)");
    }

    // --- 3 + 4: theme var write dedupe --------------------------------------
    {
        const h = buildContext();
        h.flushRaf(); // initial toggleDark flush
        const rootStyle = h.root.style;
        rootStyle.writes = 0;
        h.hooks.updateColors("#3B5BDB");
        h.flushRaf();
        const first = rootStyle.writes;
        assert(first > 0, `first palette application writes theme vars (${first})`);
        rootStyle.writes = 0;
        h.hooks.updateColors("#3B5BDB");
        h.flushRaf();
        assert(rootStyle.writes === 0, "identical palette + mode writes 0 CSS vars");
        rootStyle.writes = 0;
        h.hooks.updateColors("#E63946");
        h.flushRaf();
        assert(rootStyle.writes > 0, "different palette writes vars again");

        rootStyle.writes = 0;
        h.hooks.queueThemeVar("--spice-test-dedupe", "#abcdef");
        h.flushRaf();
        assert(rootStyle.writes === 1 && rootStyle.props["--spice-test-dedupe"] === "#abcdef", "new queued var is written");
        rootStyle.writes = 0;
        h.hooks.queueThemeVar("--spice-test-dedupe", "#abcdef");
        h.flushRaf();
        assert(rootStyle.writes === 0, "queued var with identical value is skipped");
    }

    // --- 5: single cover decode feeds CSS + warp; cache hit skips work ------
    {
        const h = buildContext();
        h.flushRaf();
        h.state.item = {
            uri: "spotify:track:1",
            metadata: { image_large_url: "https://i.scdn.co/image/abc" }
        };
        h.context.__kawarpInstance = {
            loadBase64(du) {
                h.fed.push(du);
                return Promise.resolve();
            },
            loadImage() {
                throw new Error("warp canvas must not re-download the cover");
            },
            renderFrame() {},
            resize() {}
        };
        h.hooks.coverToDataURL("https://i.scdn.co/image/abc", "spotify:track:1");
        assert(h.images.length === 1, "fresh cover loads one image");
        h.images[0].onload();
        assert(h.root.style.props["--image_url"].startsWith('url("data:image/jpeg'), "CSS --image_url is the inlined thumb");
        assert(h.fed.length === 1 && h.fed[0] === "data:image/jpeg;base64,MOCKTHUMB", "warp canvas receives the same decode (no second download)");
        const dataUrlCalls = h.counters.toDataURL;
        h.hooks.coverToDataURL("https://i.scdn.co/image/abc", "spotify:track:1");
        assert(h.images.length === 1, "cached cover reuses the cached thumb (no new Image)");
        assert(h.counters.toDataURL === dataUrlCalls, "cached cover is not re-encoded");
        assert(h.fed.length === 2, "cached cover still feeds the warp canvas from cache");
    }

    // --- 6: 30fps warp throttle + pause when hidden --------------------------
    {
        const h = buildContext({ animate: true });
        h.flushRaf(); // initial theme flush
        let renders = 0;
        h.context.__kawarpInstance = {
            transitionDuration: 2000,
            renderFrame() {
                renders++;
            },
            resize() {},
            loadImage() {},
            loadBase64() {
                return Promise.resolve();
            }
        };
        h.hooks.__kawarpSyncAnimation();
        assert(h.rafQueue.length === 1, "warp loop schedules a rAF when animated");
        for (const t of [0, 16, 33, 50, 66, 83, 100]) h.tickRaf(t);
        assert(renders === 3, `30fps throttle: ${renders} warp frames over 100ms of 60fps rAF ticks (expected 3)`);

        const before = renders;
        h.document.hidden = true;
        h.hooks.__kawarpSyncAnimation();
        h.tickRaf(133);
        h.tickRaf(166);
        assert(renders === before, "hidden window: warp loop stopped, zero frames rendered");

        h.document.hidden = false;
        h.hooks.__kawarpSyncAnimation();
        h.tickRaf(400);
        assert(renders === before + 1, "visible again: warp loop resumes and renders");
    }

    if (process.exitCode) {
        console.error("\nPerf-path tests FAILED");
    } else {
        console.log("\nPerf-path tests PASSED");
    }
})();
