import { normalizeToCanonical, isCanonicalState } from "./states.mjs";
import { MOTION_SURFACES, motionClassForState, motionCssVariables } from "./motion-tokens.mjs";

const VISUAL_IDENTITY_PENDING = "PENDING_HUMAN_APPROVAL";

function avatarContentTemplate() {
  const template = document.createElement("template");
  template.innerHTML = `
  <div class="kort-avatar-host-inner" part="inner">
    <div class="kort-avatar-support" part="support"></div>
    <div class="kort-avatar-aura" part="aura"></div>
    <img class="kort-avatar-sprite-layer" part="sprite" alt="" hidden />
    <div class="kort-avatar-fallback-body" part="fallback"></div>
    <span class="kort-avatar-pending-badge" part="pending-badge">PENDING_HUMAN_APPROVAL</span>
  </div>
`;
  return template;
}

function createKortAvatarElementClass() {
  return class KortAvatarElement extends HTMLElement {
    static get observedAttributes() {
      return ["state", "surface", "sprite-src", "reduced-motion", "appearance", "visual-identity-status"];
    }

    constructor() {
      super();
      this.attachShadow({ mode: "open" });
      const styleLink = document.createElement("link");
      styleLink.rel = "stylesheet";
      styleLink.href = new URL("./kort-motion.css", import.meta.url).href;
      this.shadowRoot.appendChild(styleLink);
      const root = document.createElement("div");
      root.className = "kort-avatar-host kort-motion--reposo kort-motion-surface--windows";
      root.appendChild(avatarContentTemplate().content.cloneNode(true));
      this.shadowRoot.appendChild(root);
      this._hostRoot = root;
      this._spriteEl = root.querySelector(".kort-avatar-sprite-layer");
      this._fallbackEl = root.querySelector(".kort-avatar-fallback-body");
      this._mediaMq = typeof window !== "undefined" ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
      if (this._mediaMq?.addEventListener) {
        this._mediaMq.addEventListener("change", () => this._applyMotion());
      }
    }

    connectedCallback() {
      this._applyMotion();
      this._applySprite();
    }

    attributeChangedCallback() {
      this._applyMotion();
      this._applySprite();
    }

    getState() {
      return this.getAttribute("state") ?? "reposo";
    }

    /**
     * @param {string} state
     */
    setState(state) {
      const canon = normalizeToCanonical(state, "auto");
      this.setAttribute("state", canon);
      return canon;
    }

    /**
     * @returns {{ width: number, height: number, state: string, hasSprite: boolean, pendingApproval: boolean }}
     */
    getMetrics() {
      const rect = this.getBoundingClientRect();
      const spriteVisible = this._spriteEl && !this._spriteEl.hidden;
      return {
        width: rect.width,
        height: rect.height,
        state: this.getState(),
        hasSprite: Boolean(spriteVisible && this.getAttribute("sprite-src")),
        pendingApproval:
          (this.getAttribute("visual-identity-status") ?? VISUAL_IDENTITY_PENDING) === VISUAL_IDENTITY_PENDING,
      };
    }

    _resolveReducedMotion() {
      const attr = this.getAttribute("reduced-motion");
      if (attr === "true") return true;
      if (attr === "false") return false;
      return Boolean(this._mediaMq?.matches);
    }

    _applyMotion() {
      const rawState = this.getAttribute("state") ?? "reposo";
      const canon = normalizeToCanonical(rawState, "auto");
      const surface = MOTION_SURFACES.includes(this.getAttribute("surface"))
        ? this.getAttribute("surface")
        : "windows";
      const reduced = this._resolveReducedMotion();
      const classes = motionClassForState(canon, surface).split(" ");
      this._hostRoot.className = `kort-avatar-host ${classes.join(" ")}`;
      this._hostRoot.toggleAttribute("data-reduced-motion", reduced);
      this._hostRoot.setAttribute("data-reduced-motion", reduced ? "true" : "false");
      const vars = motionCssVariables(surface, reduced);
      for (const [k, v] of Object.entries(vars)) {
        this._hostRoot.style.setProperty(k, v);
      }
      const appearance = this.getAttribute("appearance");
      if (appearance != null && appearance !== "") {
        this._hostRoot.style.setProperty("--kort-appearance", appearance);
      }
      const vis = this.getAttribute("visual-identity-status") ?? VISUAL_IDENTITY_PENDING;
      this._hostRoot.toggleAttribute("data-identity-pending", vis === VISUAL_IDENTITY_PENDING);
      if (!isCanonicalState(canon)) {
        this.setAttribute("state", "reposo");
      }
    }

    _applySprite() {
      const src = this.getAttribute("sprite-src");
      if (src && this._spriteEl) {
        this._spriteEl.src = src;
        this._spriteEl.hidden = false;
        if (this._fallbackEl) this._fallbackEl.hidden = true;
      } else {
        if (this._spriteEl) {
          this._spriteEl.removeAttribute("src");
          this._spriteEl.hidden = true;
        }
        if (this._fallbackEl) this._fallbackEl.hidden = false;
      }
    }
  };
}

/** @type {ReturnType<typeof createKortAvatarElementClass> | null} */
let KortAvatarElementExport = null;

export function getKortAvatarElementClass() {
  if (typeof HTMLElement === "undefined") return null;
  if (!KortAvatarElementExport) KortAvatarElementExport = createKortAvatarElementClass();
  return KortAvatarElementExport;
}

export const KortAvatarElement = new Proxy(
  {},
  {
    get(_t, prop) {
      const Cls = getKortAvatarElementClass();
      if (!Cls) return undefined;
      return Cls[prop];
    },
  },
);

export function registerKortAvatarElement(tagName = "kort-avatar") {
  if (typeof customElements === "undefined") return false;
  const Cls = getKortAvatarElementClass();
  if (!Cls) return false;
  if (!customElements.get(tagName)) {
    customElements.define(tagName, Cls);
  }
  return true;
}