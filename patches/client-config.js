(() => {
  const HOST = "foundry.example.com";
  const origin = window.location.origin;
  const wsOrigin = origin.replace(/^http/, "ws");
  const hostPattern = new RegExp(`(https?|wss?):\\\\?/\\\\?/${HOST.replace(/\./g, "\\.")}`, "g");
  const rewriteText = (text) =>
    text.replace(hostPattern, (_, scheme) => (scheme.startsWith("ws") ? wsOrigin : origin));

  const rewriteUrl = (input) => {
    if (typeof input !== "string") return input;
    return input.includes(HOST) ? rewriteText(input) : input;
  };

  document.querySelectorAll("meta[name^='x-workspace-']").forEach((meta) => {
    const content = meta.getAttribute("content");
    if (content?.includes(HOST)) meta.setAttribute("content", rewriteText(content));
  });

  const nativeFetch = window.fetch;
  window.fetch = function (input, init) {
    if (typeof input === "string") return nativeFetch.call(this, rewriteUrl(input), init);
    if (input instanceof URL) return nativeFetch.call(this, rewriteUrl(input.href), init);
    if (input instanceof Request && input.url.includes(HOST))
      return nativeFetch.call(this, new Request(rewriteUrl(input.url), input), init);
    return nativeFetch.call(this, input, init);
  };

  const nativeOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    return nativeOpen.call(this, method, rewriteUrl(String(url)), ...rest);
  };

  const NativeWebSocket = window.WebSocket;
  window.WebSocket = new Proxy(NativeWebSocket, {
    construct: (target, args) => Reflect.construct(target, [rewriteUrl(String(args[0])), ...args.slice(1)]),
  });

  if (window.EventSource) {
    const NativeEventSource = window.EventSource;
    window.EventSource = new Proxy(NativeEventSource, {
      construct: (target, args) => Reflect.construct(target, [rewriteUrl(String(args[0])), ...args.slice(1)]),
    });
  }

  if (navigator.sendBeacon) {
    const nativeBeacon = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = (url, data) => nativeBeacon(rewriteUrl(String(url)), data);
  }

  const nativeWindowOpen = window.open;
  window.open = function (url, ...rest) {
    return nativeWindowOpen.call(this, typeof url === "string" ? rewriteUrl(url) : url, ...rest);
  };

  const OriginalPromise = window.Promise;
  window.Promise = class Promise extends OriginalPromise {
    then(onFulfilled, onRejected) {
      return super.then(
        onFulfilled ? (...args) => {
          try {
            return onFulfilled(...args);
          } catch (e) {
            if (e instanceof TypeError && e.message.includes("'call'")) {
              console.warn("Intercepted missing module error:", e);
              const DummyComponent = function() { return null; };
              return new Proxy(DummyComponent, {
                get(target, prop) {
                  if (prop === '__esModule') return true;
                  return DummyComponent;
                }
              });
            }
            throw e;
          }
        } : undefined,
        onRejected
      );
    }
  };

  window.addEventListener(
    "error",
    (e) => {
      if (e.target && e.target.tagName === "SCRIPT") {
        const el = e.target;
        const dataWebpack = el.getAttribute("data-webpack");
        if (dataWebpack) {
          const match = dataWebpack.match(/:chunk-(.+)$/);
          if (match) {
            const chunkId = match[1];
            const toPush = [
              [isNaN(Number(chunkId)) ? chunkId : Number(chunkId)],
              {},
              function(__webpack_require__) {
                if (!__webpack_require__.m.__patched_by_fossantir) {
                  __webpack_require__.m.__patched_by_fossantir = true;
                  const origM = __webpack_require__.m;
                  __webpack_require__.m = new Proxy(origM, {
                    get(target, prop) {
                      if (!(prop in target)) {
                        return function(module, exports, require) {
                          const Dummy = function() { return null; };
                          module.exports = new Proxy(Dummy, {
                            get(target, name) {
                              if (name === "__esModule") return true;
                              if (name === Symbol.toPrimitive) return () => "";
                              if (typeof name === "symbol") return target[name];
                              return Dummy;
                            },
                          });
                        };
                      }
                      return target[prop];
                    }
                  });
                }
              }
            ];
            for (const key of Object.keys(self)) {
              if (key.endsWith("JsonpFunction") || key.startsWith("webpackChunk")) {
                const arr = self[key] = self[key] || [];
                arr.push(toPush);
              }
            }
            if (typeof el.onload === "function") {
              setTimeout(() => {
                el.onload({ type: "load", target: el });
              }, 0);
            }
            e.preventDefault();
            e.stopImmediatePropagation();
            return;
          }
        }
      }
    },
    true
  );

  document.addEventListener(
    "click",
    (event) => {
      const anchor = event.target instanceof Element ? event.target.closest("a[href]") : null;
      const href = anchor?.getAttribute("href");
      if (anchor && href?.includes(HOST)) anchor.setAttribute("href", rewriteUrl(href));
    },
    true,
  );

  const nativeAddEventListener = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (type, ...rest) {
    if (type === "DOMNodeInserted") return;
    return nativeAddEventListener.call(this, type, ...rest);
  };

  const nativeConsoleError = console.error;
  console.error = (...args) => {
    if (typeof args[0] === "string" && /^\[Blueprint\] Could not load ".+-u-hc-h23" date-fns locale/.test(args[0])) return;
    if (typeof args[0] === "string" && args[0].startsWith("A callback created with `useEventCallback` was called during the initial render")) return;
    nativeConsoleError.apply(console, args);
  };

  window.addEventListener(
    "error",
    (event) => {
      if (!String(event.message).includes("If using MapboxLanguage with a Mapbox style")) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    true,
  );

  const currentToken = document.cookie.split(";").map((c) => c.trim()).find((c) => c.startsWith("PALANTIR_TOKEN="))?.slice("PALANTIR_TOKEN=".length);
  if (currentToken?.split(".").length !== 3) {
    const segment = (value) => btoa(JSON.stringify(value)).replace(/=+$/, "");
    const iat = Math.floor(Date.now() / 1000);
    const sub = btoa(String.fromCharCode(...new Uint8Array(16))).replace(/=+$/, "");
    const placeholder = [segment({ alg: "none", typ: "JWT" }), segment({ iss: "multipass", sub, sid: "", iat, exp: iat + 86400 }), segment({ sig: "bootstrap" })].join(".");
    document.cookie = `PALANTIR_TOKEN=${placeholder}; path=/; SameSite=Lax`;
  }
})();
