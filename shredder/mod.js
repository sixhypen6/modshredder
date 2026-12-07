/* =========================================================
   RUNEGUN MOD · SHREDDER
   The whirling void-saw warden, shipped as its own mod:

     · an 80-vitality hunter whose blade grinds anything in reach
     · debris shards fire automatically while the saw has a target
     · dashing drives the blade harder and grants a short reprieve
     · SCATTER / PIERCE / RICOCHET widen and deepen the grind
     · VENOM comes off the blade, every third bite on the same foe

   The base game has no saw code at all — everything below lives in this
   mod and wraps base-game globals at load time, so a new base build can
   be dropped in without re-porting the character.
   ========================================================= */
(function () {
  "use strict";

  const COLOR = "#7a62bd";
  const SAW_VENOM_EVERY = 3;
  const SAW_VENOM_DESC = "The blade itself is poisoned. Every third bite on the same horror leaves a standing pool behind it.";

  window.ModAPI.registerBundled({
    id: "shredder",
    name: "SHREDDER",
    author: "runegunmodloader · built-in",
    glyph: "ᛃ",
    color: COLOR,
    version: 1
  }, function (ModAPI) {
    /* the panel can re-run a mod in the same page (toggle/reinstall); never
       wrap the base globals twice or the wrappers would stack */
    if (window.__shredderInstalled) return;
    window.__shredderInstalled = true;

    /* ---------- the warden ---------- */
    ModAPI.registerPackage({
      characters: {
        shredder: {
          name: "SHREDDER", glyph: "ᛃ", color: COLOR, cost: 40000,
          desc: "80 vitality. Wields a whirling void-saw that grinds nearby horrors and launches rune-etched debris when you fire. Dashing makes the saw hit harder.",
          hp: 80, speed: 300, dashCd: 0.95, dashDur: 0.3, dashSpeed: 920,
          startRunes: 0, rerolls: 2,
          sawReach: 76,
          weaponBase: { dmg: 6, rate: 8, size: 4, count: 1 }
        }
      }
    });
    ModAPI.registerSaloonCharacter({
      id: "shredder",
      char: "shredder",
      skin: "voidt",
      x: 1080,
      y: 646,
      aim: -Math.PI / 2,
      lines: [
        "I don't need to fire. The saw handles the crowd.",
        "Fastest clear I've ever had. The blade never lets up.",
        "Keep moving, keep cutting. That's the whole sermon.",
        "They say I'm overpowered. The horrors can file a complaint."
      ]
    });

    /* ---------- helpers ---------- */
    const clampNum = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

    /* one poison pool — the same numbers the bullet path uses in the base game.
       Pools that mostly overlap refresh instead of piling up; a fast blade can
       otherwise lay hundreds of discs and crush a low-RAM phone's GPU. */
    function dropSawVenomPool(x, y, venom, owner) {
      if (!(venom > 0)) return;
      let near = null;
      for (const pu of puddles) {
        if (pu.team === "p" && !pu.lava && !pu.vortex && !pu.phase && !pu.slime &&
            dist2(x, y, pu.x, pu.y) < (pu.r * 0.5) ** 2) { near = pu; break; }
      }
      if (near) {
        near.t = Math.min(near.t, 0.3); near.life = 4;
        near.r = Math.max(near.r, 26 + 14 * venom);
        near.dmg = Math.max(near.dmg, 3 + 2 * venom);
        return;
      }
      if (puddles.length < 140)
        puddles.push({ x, y, r: 26 + 14 * venom, t: 0, life: 4,
          team: "p", dmg: 3 + 2 * venom, color: "#7dff5e", tickMap: {}, owner });
    }

    /* ---------- SCATTER's pellet split is recovered by the blade ----------
       The base SCATTER rune divides a shot's damage across its pellets. The saw
       is one bite, not a fan, so remember the split factor as the rune runs and
       divide it back out of the blade's damage. Wrapping the rune (rather than
       recomputing the formula) keeps CLASSIC and any future fan shape working. */
    if (typeof RUNES !== "undefined" && RUNES.scatter && typeof RUNES.scatter.mod === "function") {
      const origScatter = RUNES.scatter.mod;
      RUNES.scatter.mod = function (m, n) {
        const before = m.dmg;
        origScatter.call(this, m, n);
        if (m.dmg !== before) m.scatterSplit = (m.scatterSplit || 1) * (m.dmg / before);
      };
    }

    /* ---------- weapon maths: the blade reads the same runes ---------- */
    if (typeof window.buildWeaponModsFrom === "function") {
      const origBuild = window.buildWeaponModsFrom;
      window.buildWeaponModsFrom = function (runes, char) {
        const m = origBuild.apply(this, arguments);
        if (char === "shredder") {
          const r = runes || {};
          const scatter = r.scatter || 0, pierce = r.pierce || 0, bounce = r.ricochet || 0;
          /* runes with no projectile analogue still speak to the blade:
             SCATTER widens the grind, PIERCE and RICOCHET bite deeper */
          m.shredDmgMul = 1 + scatter * 0.1 + pierce * 0.1 + bounce * 0.1;
          m.sawReach = clampNum((CHARS.shredder.sawReach || 76) + (m.size - 4) * 1.5 +
            Math.max(0, m.speed - 540) * 0.1 + scatter * 60, 48, 220);
          /* TWIN has no second blade, so it folds into the one that exists */
          m.dmg *= 1 + m.twin * 0.4;
          m.rate *= 1 + m.twin * 0.25;
          if (m.rate > 20) { m.dmg *= m.rate / 20; m.rate = 20; }
          m.rate = clampNum(m.rate, 0.8, 20);
          /* the blade swings with the undivided figure — SCATTER softens the
             debris pellets, never the saw itself */
          m.sawDmg = m.dmg / (m.scatterSplit || 1);
        }
        return m;
      };
    }

    /* ---------- the saw tick ---------- */
    function updateSaw(p, dt) {
      if (p.char !== "shredder") { p.sawHitTarget = null; return; }
      const m = p.mods;
      if (!m) return;
      p.sawHitTarget = null;
      /* Guns are holstered in the Singular; the idle blade must be still too. */
      if (Game.inSaloon) return;
      p.sawRot = (p.sawRot || 0) + dt * (28 + (m.rate - 8) * 4 + (m.speed / 540 - 1) * 10);
      if (p.downed || p.hp <= 0) return;

      const reach = m.sawReach || 76;
      /* SEEKER on a saw build: the blade's hunger bends the room. Prey inside the
         outer ring is dragged toward the grind, so a bullet-only rune still
         answers when the trigger is a whirling blade. */
      const pull = m.homing ? Math.min(80, m.homing * 7) : 0;
      const hourStill = !!(Game.deep && Game.deep.stillT > 0);   // the stopped hour freezes the drag too
      if (pull && !hourStill) {
        const grabR = Math.min(300, reach * 1.6), holdR = reach * 0.7;
        for (const e of enemies) {
          if (e.dead || e.ghost || e.spawnT > 0 || e.team === "p" || e.boss || e.buffed) continue;
          const d2 = dist2(p.x, p.y, e.x, e.y);
          if (d2 > grabR * grabR || d2 < holdR * holdR) continue;
          const a = angTo(e.x, e.y, p.x, p.y);
          e.x += Math.cos(a) * pull * dt;
          e.y += Math.sin(a) * pull * dt;
          if (particles.length < 360 && Math.random() < 0.02)
            particles.push({ x: e.x + rnd(-6, 6), y: e.y + rnd(-6, 6),
              vx: Math.cos(a) * 120, vy: Math.sin(a) * 120,
              t: 0, life: 0.2, r: rnd(1, 2), color: "#a99bd8" });
        }
      }

      let nearest = Infinity;
      for (const e of enemies) {
        if (e.dead || e.ghost || e.spawnT > 0 || e.team === "p") continue;
        const d = dist2(p.x, p.y, e.x, e.y);
        if (d < (reach + e.r) ** 2 && d < nearest) { nearest = d; p.sawHitTarget = e; }
      }

      /* Turning the aim accelerates the saw, preserving the original feel. */
      let dAim = Math.abs(p.aim - (p.lastAim === undefined ? p.aim : p.lastAim));
      if (dAim > Math.PI) dAim = Math.abs(dAim - TAU);
      p.lastAim = p.aim;
      p.sawT = (p.sawT || 0) - (dt + Math.min(dAim, 0.4) * 0.4);
      if (p.sawT > 0) return;
      p.sawT = 0.1;

      const damage = (m.sawDmg || m.dmg) * (m.rate / 5) * (m.shredDmgMul || 1) *
        (p.dashT > 0 ? 2.5 : 1);
      /* GUEST: damageEnemy is cosmetic there (the host owns every point), so the
         guest must not seed pools the host never made */
      const venom = (typeof Net === "undefined" || Net.role !== "guest") ? (m.venom || 0) : 0;
      for (const e of enemies) {
        if (e.dead || e.ghost || e.spawnT > 0 || e.team === "p") continue;
        if (dist2(p.x, p.y, e.x, e.y) >= (reach + e.r) ** 2) continue;
        damageEnemy(e, damage, { owner: p, x: p.x, y: p.y, knock: m.knock * 0.4, melee: true });
        /* VENOM on the blade itself — the debris can't cover every angle */
        if (venom && !e.dead) {
          e.sawVenomBites = (e.sawVenomBites || 0) + 1;
          if (e.sawVenomBites >= SAW_VENOM_EVERY) {
            e.sawVenomBites = 0;
            dropSawVenomPool(e.x, e.y, venom, p);
          }
        }
        if (particles.length < 480) particles.push({
          x: (p.x + e.x) / 2, y: (p.y + e.y) / 2,
          vx: rnd(-120, 120), vy: rnd(-120, 120),
          t: 0, life: 0.12, r: rnd(1.5, 3), color: "#fff3c8" });
      }
      /* the target may have died to this bite — re-seat the debris aim */
      if (p.sawHitTarget && p.sawHitTarget.dead) {
        p.sawHitTarget = null;
        nearest = Infinity;
        for (const e of enemies) {
          if (e.dead || e.ghost || e.spawnT > 0 || e.team === "p") continue;
          const d = dist2(p.x, p.y, e.x, e.y);
          if (d < (reach + e.r) ** 2 && d < nearest) { nearest = d; p.sawHitTarget = e; }
        }
      }
    }

    /* ---------- firing: no trigger — debris answers the grind ---------- */
    if (typeof window.fireWeapon === "function") {
      const origFire = window.fireWeapon;
      window.fireWeapon = function (p, inp, dt) {
        if (!p || p.char !== "shredder") return origFire.apply(this, arguments);
        const m = p.mods || (p.mods = buildWeaponModsFrom(p.runes || {}, p.char));
        p.fireT -= dt;
        /* touch manual aim normally resolves inside the base trigger path */
        if (inp.touchMode && inp.aimMode !== "auto" && inp.aiming)
          p.aim = Math.atan2(inp.aimY, inp.aimX);
        if (Game.inSaloon) {
          if (inp.mouseDown || (inp.touchMode && inp.aiming)) {
            if (typeof saloonHolster === "function") saloonHolster(p);
          }
          updateSaw(p, dt);
          return;
        }
        updateSaw(p, dt);
        if (p.fireT > 0) return;
        let target = p.sawHitTarget;
        if (!target || target.dead || target.team === "p") target = null;
        if (!target) return;
        const jamMul = (typeof curseActive === "function" && curseActive(p, "jam")) ? 0.5 : 1;
        p.fireT = 1 / (m.rate * jamMul);
        const aimAt = p.aim;
        /* start the debris a little inside the blade: spawnShot pushes it 18px
           out, and a horror pressed against you must still be in front of the shards */
        spawnShot(p, p.x - Math.cos(aimAt) * 12, p.y - Math.sin(aimAt) * 12, aimAt, target);
        p.kickT = 0.07;
        Game.shake = Math.max(Game.shake, 1.5);
        if (typeof AudioFX !== "undefined") AudioFX.shoot();
        if (particles.length < 460) {
          const rim = (m.sawReach || 76) * 0.8;
          for (let k = 0; k < 3; k++) {
            const pa = aimAt + rnd(-0.45, 0.45);
            particles.push({ x: p.x + Math.cos(aimAt) * rim, y: p.y + Math.sin(aimAt) * rim,
              vx: Math.cos(pa) * rnd(80, 220), vy: Math.sin(pa) * rnd(80, 220),
              t: 0, life: rnd(0.12, 0.26), r: rnd(1.5, 3), color: pick(["#a99bd8", "#fff3c8", "#7a62bd"]) });
          }
        }
      };
    }

    /* ---------- debris: blade-sized shards that outlive a slowed shot ---------- */
    if (typeof window.spawnShot === "function") {
      const origSpawn = window.spawnShot;
      window.spawnShot = function (p, x, y, baseAim, skip) {
        if (!p || p.char !== "shredder" || !p.mods) return origSpawn.apply(this, arguments);
        const m = p.mods;
        const before = bullets.length;
        const r = origSpawn.apply(this, arguments);
        const life = Math.max(1.5, (m.sawReach || 76) * 1.8 / Math.max(120, m.speed));
        for (let i = before; i < bullets.length; i++) {
          const b = bullets[i];
          b.r = 5 + m.size * 0.35;
          b.life = life;
          /* the blade's violet wake — elemental debris keeps its element's hue */
          b.saw = true;
          if (!b.venom && !b.ember && !b.frost && !b.storm) b.shard = true;
        }
        return r;
      };
    }

    /* ---------- the dash: 920 px/s and a short reprieve at the end ---------- */
    if (typeof window.updatePlayer === "function") {
      const origUpdate = window.updatePlayer;
      window.updatePlayer = function (p, inp, dt) {
        const wasDash = !!(p && p.char === "shredder" && p.dashT > 0);
        const r = origUpdate.apply(this, arguments);
        if (p && p.char === "shredder") {
          /* the base dash is a flat 720; the Shredder's sheet says 920 */
          if (p.dashT > 0) {
            const extra = Math.max(0, (p.dashSpeed || 920) - 720);
            p.x += Math.cos(p.dashAng) * extra * dt;
            p.y += Math.sin(p.dashAng) * extra * dt;
            collideWorld(p);
          }
          if (wasDash && p.dashT <= 0) p.iframes = Math.max(p.iframes || 0, 0.45);
        }
        return r;
      };
    }

    /* ---------- the saw, drawn exactly as runegunp's Shredder ----------
       The base drawWarden has no shredder branch, so this mod supplies the
       whole body: the independent blade first (behind), then the industrial
       trapezoid aligned to aim. Base effects that other runes add (dash arc,
       shield, time field, thorns, wrath) are kept alongside it. */
    function drawShredderWarden(P) {
      const isLocal = P === localPlayer();
      const blink = P.iframes > 0 && Math.floor(Game.time * 14) % 2 === 0;
      /* VEIL: gone between worlds — only a flickering outline betrays where the warden drifts */
      if (!blink && P.veilT > 0) {
        cx.globalAlpha = 0.3;
        cx.strokeStyle = "#5ee6ff"; cx.lineWidth = 2;
        cx.setLineDash([3, 7]);
        cx.beginPath(); cx.arc(P.x, P.y, P.r + 3 + Math.sin(Game.time * 22) * 2, 0, TAU); cx.stroke();
        cx.setLineDash([]); cx.globalAlpha = 1;
      }
      const col = P.dashT > 0 ? "#5ee6ff" : skinColorFor(P);
      const hpFrac = P.maxHp > 0 ? clampNum(P.hp / P.maxHp, 0, 1) : 1;
      cx.shadowColor = col; cx.shadowBlur = 14; cx.globalAlpha = 1;
      /* the barrels: gun warpaint wins outright; bare metal takes the ruling rune's hue */
      let tint = (typeof gunSkinColorFor === "function" && gunSkinColorFor(P)) || "#8a86a0";
      if (!P.gunSkin) {
        let most = 0;
        for (const id in P.runes) if (P.runes[id] > most) { most = P.runes[id]; tint = RUNES[id].color; }
      }
      const aim = P.aim;
      const kick = P.kickT > 0 ? (P.kickT / 0.09) * 3 : 0;
      const px = P.x - Math.cos(aim) * kick, py = P.y - Math.sin(aim) * kick;
      const perpX = Math.cos(aim + Math.PI / 2), perpY = Math.sin(aim + Math.PI / 2);

      /* WRATH aura: the gun's fury made visible — the nearer death, the redder the rage */
      if (P.mods && P.mods.wrath > 0 && hpFrac < 0.3) {
        const rage = Math.min(1, P.mods.wrath * (1 - hpFrac));
        const pulse = 0.75 + 0.25 * Math.sin(Game.time * 9);
        const rr = P.r + 8 + 2 * Math.sin(Game.time * 9);
        cx.save();
        cx.shadowColor = "#ff3d2e"; cx.shadowBlur = 18;
        cx.fillStyle = "#ff3d2e"; cx.globalAlpha = (0.10 + 0.14 * rage) * pulse;
        cx.beginPath(); cx.arc(px, py, rr, 0, TAU); cx.fill();
        cx.strokeStyle = "#ff3d2e"; cx.lineWidth = 2.5; cx.globalAlpha = (0.35 + 0.45 * rage) * pulse;
        cx.beginPath(); cx.arc(px, py, rr, 0, TAU); cx.stroke();
        cx.restore();
        cx.shadowColor = col; cx.shadowBlur = 14; cx.globalAlpha = 1;
      }

      if (!blink && !(P.veilT > 0)) {
        const mods = P.mods || {};
        cx.save(); cx.translate(px, py);
        cx.fillStyle = col;
        /* 1. the independent blade, behind the body */
        cx.save();
        const sawR = mods.sawReach || (CHARS.shredder && CHARS.shredder.sawReach) || 76;
        cx.rotate(Game.inSaloon ? Game.time * 2.8 : (P.sawRot || 0));
        cx.strokeStyle = col; cx.lineWidth = 3;
        cx.beginPath(); cx.arc(0, 0, sawR * 0.65, 0, TAU); cx.stroke();
        cx.fillStyle = col;
        const teeth = 12;
        for (let i = 0; i < teeth; i++) {
          cx.rotate(TAU / teeth);
          cx.beginPath();
          cx.moveTo(sawR * 0.6, -3);
          cx.lineTo(sawR * 0.95, 0);
          cx.lineTo(sawR * 0.6, 3);
          cx.closePath(); cx.fill();
        }
        cx.restore();

        /* 2. the body, aligned to aim: heavy industrial trapezoid */
        cx.rotate(aim);
        cx.beginPath();
        cx.moveTo(-10, -12); cx.lineTo(12, -8); cx.lineTo(12, 8); cx.lineTo(-10, 12);
        cx.closePath(); cx.fill();
        cx.fillStyle = "#0b0b14"; cx.fillRect(2, -3, 6, 6);   // visor
        /* central hub */
        cx.beginPath(); cx.arc(0, 0, 8, 0, TAU); cx.fill();
        cx.fillStyle = tint; cx.font = "bold 9px monospace";
        cx.textAlign = "center"; cx.textBaseline = "middle";
        cx.fillText("ᛃ", 0, 1);
        drawCracks(cx, hpFrac, 12);
        cx.restore();
        cx.shadowBlur = 0;
        cx.lineCap = "butt";
        cx.globalAlpha = 1;
      }

      /* --- dash cooldown indicator: reload arc, LOCAL warden only --- */
      if (isLocal && P.dashT <= 0) {
        const rr = P.r + 9;
        const cdFrac = P.dashCdBase > 0 ? clampNum(P.dashCd / P.dashCdBase, 0, 1) : 0;
        if (cdFrac > 0) {
          cx.globalAlpha = 0.25; cx.strokeStyle = "#5ee6ff"; cx.lineWidth = 3;
          cx.beginPath(); cx.arc(P.x, P.y, rr, 0, TAU); cx.stroke();
          cx.globalAlpha = 0.95; cx.lineWidth = 3; cx.lineCap = "round";
          cx.beginPath(); cx.arc(P.x, P.y, rr, -Math.PI / 2, -Math.PI / 2 + (1 - cdFrac) * TAU); cx.stroke();
          cx.lineCap = "butt";
          cx.globalAlpha = 0.6; cx.fillStyle = "#5ee6ff"; cx.font = "bold 8px monospace"; cx.textAlign = "center";
          cx.fillText("RELOAD", P.x, P.y + rr + 10);
        }
        cx.globalAlpha = 1;
      }

      /* --- BULWARK shield: orbiting barrier with a pip per remaining charge --- */
      if (P.shield > 0) {
        const rr = P.r + 15;
        const pulse = 0.55 + 0.25 * Math.sin(Game.time * 5);
        cx.save();
        cx.shadowColor = "#e0a86b"; cx.shadowBlur = 14;
        cx.globalAlpha = pulse; cx.strokeStyle = "#e0a86b"; cx.lineWidth = 2.5;
        cx.beginPath(); cx.arc(P.x, P.y, rr, 0, TAU); cx.stroke();
        cx.globalAlpha = pulse * 0.18; cx.fillStyle = "#e0a86b";
        cx.beginPath(); cx.arc(P.x, P.y, rr, 0, TAU); cx.fill();
        cx.shadowBlur = 8; cx.globalAlpha = 1; cx.fillStyle = "#ffe2b0";
        for (let i = 0; i < P.shield; i++) {
          const a = -Math.PI / 2 + i / Math.max(P.shieldMax, 1) * TAU + Game.time * 0.9;
          cx.beginPath(); cx.arc(P.x + Math.cos(a) * rr, P.y + Math.sin(a) * rr, 3.2, 0, TAU); cx.fill();
        }
        cx.restore();
      }

      /* STILLPOINT — the faint bubble where time crawls */
      if (P.mods && P.mods.timeField) {
        const R = P.mods.timeR;
        cx.save(); cx.translate(P.x, P.y);
        cx.globalAlpha = 0.08; cx.fillStyle = "#6be0d4";
        cx.beginPath(); cx.arc(0, 0, R, 0, TAU); cx.fill();
        cx.globalAlpha = 0.35 + 0.15 * Math.sin(Game.time * 2);
        cx.strokeStyle = "#6be0d4"; cx.lineWidth = 1.5; cx.setLineDash([3, 9]);
        cx.rotate(Game.time * 0.3);
        cx.beginPath(); cx.arc(0, 0, R, 0, TAU); cx.stroke();
        cx.setLineDash([]); cx.restore(); cx.globalAlpha = 1;
      }

      /* PRICKLE — a bristling ring of barbs around the carrier */
      if (P.mods && P.mods.prickle) {
        const R = P.mods.prickleR, spikes = 22 + Math.round(P.mods.prickle * 6);
        cx.save(); cx.translate(P.x, P.y); cx.rotate(Game.time * 0.6);
        cx.strokeStyle = "#d6e85a"; cx.globalAlpha = 0.5 + 0.2 * Math.sin(Game.time * 5);
        cx.lineWidth = 1.5; cx.shadowColor = "#d6e85a"; cx.shadowBlur = 6;
        cx.beginPath();
        for (let k = 0; k < spikes; k++) {
          const a = k / spikes * TAU;
          cx.moveTo(Math.cos(a) * (R - 7), Math.sin(a) * (R - 7));
          cx.lineTo(Math.cos(a) * (R + 4), Math.sin(a) * (R + 4));
        }
        cx.stroke();
        cx.globalAlpha = 0.16;
        cx.beginPath(); cx.arc(0, 0, R, 0, TAU); cx.stroke();
        cx.restore(); cx.shadowBlur = 0; cx.globalAlpha = 1;
      }
    }

    if (typeof window.drawWarden === "function") {
      const origDrawWarden = window.drawWarden;
      window.drawWarden = function (P) {
        /* downed / disconnected bodies keep every base-game treatment */
        if (!P || P.char !== "shredder" || P.gone || P.downed)
          return origDrawWarden.apply(this, arguments);
        drawShredderWarden(P);
      };
    }

    /* ---------- the cutscene silhouette ---------- */
    if (typeof window.cutDrawChar === "function") {
      const origCut = window.cutDrawChar;
      window.cutDrawChar = function (x, y, rot, sx, sy, col, alpha, flame, charType) {
        if (charType !== "shredder") return origCut.apply(this, arguments);
        const gun = (typeof gunSkinColor === "function" && gunSkinColor()) || col;
        const now = (typeof performance !== "undefined" && performance.now ? performance.now() : 0) / 1000;
        cx.save();
        cx.translate(x, y); cx.rotate(rot); cx.scale(sx, sy);
        cx.globalAlpha = alpha;
        /* the engine flame the other wardens get in the chase */
        if (flame > 0) {
          const f = 14 + Math.random() * 12 * flame;
          cx.fillStyle = "#ffd23d"; cx.shadowColor = "#ff5e2e"; cx.shadowBlur = 14;
          cx.beginPath(); cx.moveTo(-11, -4); cx.lineTo(-11 - f, 0); cx.lineTo(-11, 4); cx.closePath(); cx.fill();
          cx.shadowBlur = 0;
        }
        /* jagged industrial body behind a whirling void-saw */
        const sawR = 20;
        cx.fillStyle = col;
        cx.save(); cx.rotate(now * 7);
        cx.strokeStyle = gun; cx.lineWidth = 2.5;
        cx.beginPath(); cx.arc(0, 0, sawR * 0.62, 0, TAU); cx.stroke();
        cx.fillStyle = gun;
        for (let i = 0; i < 10; i++) {
          cx.rotate(TAU / 10);
          cx.beginPath(); cx.moveTo(sawR * 0.58, -2.5); cx.lineTo(sawR, 0); cx.lineTo(sawR * 0.58, 2.5); cx.closePath(); cx.fill();
        }
        cx.restore();
        cx.fillStyle = col;
        cx.beginPath(); cx.moveTo(-10, -12); cx.lineTo(12, -8); cx.lineTo(12, 8); cx.lineTo(-10, 12); cx.closePath(); cx.fill();
        cx.fillStyle = "#0a0a14"; cx.fillRect(2, -3, 6, 6);
        cx.beginPath(); cx.arc(0, 0, 8, 0, TAU); cx.fill();
        cx.fillStyle = col; cx.font = "bold 9px monospace"; cx.textAlign = "center"; cx.textBaseline = "middle";
        cx.fillText("ᛃ", 0, 1);
        cx.restore();
        cx.globalAlpha = 1;
      };
    }

    /* ---------- the held-runes codex reads the blade ---------- */
    if (typeof window.runeStatLines === "function") {
      const origLines = window.runeStatLines;
      window.runeStatLines = function (p, id) {
        const L = origLines.apply(this, arguments);
        if (!p || p.char !== "shredder" || !(p.runes[id] > 0)) return L;
        const full = buildWeaponModsFrom(p.runes, p.char);
        const lessRunes = Object.assign({}, p.runes); delete lessRunes[id];
        const w = buildWeaponModsFrom(lessRunes, p.char);
        if (full.sawReach !== undefined && Math.abs(full.sawReach - w.sawReach) > 0.05) {
          const sd = full.sawReach - w.sawReach;
          L.push("SAW REACH " + (sd > 0 ? "+" : "\u2212") + Math.round(Math.abs(sd)));
        }
        if (full.shredDmgMul !== undefined && Math.abs(full.shredDmgMul - w.shredDmgMul) > 0.005)
          L.push("SAW DAMAGE " + (full.shredDmgMul / w.shredDmgMul >= 1 ? "+" : "\u2212") +
            Math.round(Math.abs(full.shredDmgMul / w.shredDmgMul - 1) * 100) + "%");
        if (full.sawReach !== undefined && full.homing !== w.homing)
          L.push("SAW PULL " + Math.round(Math.min(80, full.homing * 7)) + " px/s");
        if (id === "venom" && full.venom !== w.venom)
          L.push("THE BLADE PLANTS ONE EVERY " + SAW_VENOM_EVERY + " BITES ON THE SAME FOE");
        return L;
      };
    }

    /* the held panel's gun line gains the saw's own numbers */
    if (typeof window.renderHeld === "function") {
      const origHeld = window.renderHeld;
      window.renderHeld = function (gunEl, gridEl) {
        const r = origHeld.apply(this, arguments);
        const p = typeof localPlayer === "function" ? localPlayer() : null;
        if (!p || p.char !== "shredder") return r;
        const m = buildWeaponModsFrom(p.runes, p.char);
        const el = document.getElementById(gunEl || "gunLine");
        if (el) el.innerHTML += " · SAW <span>" +
          Math.round((m.sawDmg || m.dmg) * (m.rate / 5) * (m.shredDmgMul || 1)) +
          "</span> · REACH <span>" + Math.round(m.sawReach) + "</span>";
        /* the VENOM card describes a bullet trigger the Shredder doesn't have */
        const grid = document.getElementById(gridEl || "heldGrid");
        if (grid) for (const card of grid.children) {
          const nm = card.querySelector(".nm");
          if (nm && nm.textContent === "VENOM") {
            const ds = card.querySelector(".ds");
            if (ds) ds.textContent = SAW_VENOM_DESC;
          }
        }
        return r;
      };
    }

    /* the choice cards get the same correction */
    if (typeof window.renderRuneChoice === "function") {
      const origChoice = window.renderRuneChoice;
      window.renderRuneChoice = function () {
        const r = origChoice.apply(this, arguments);
        const ch = (typeof players !== "undefined" && players[Game.pendingPickupBy]) ||
          (typeof localPlayer === "function" ? localPlayer() : null);
        if (!ch || ch.char !== "shredder") return r;
        const cards = document.querySelectorAll("#rcCards .rc-rune-card");
        for (const card of cards) {
          const nm = card.querySelector(".rc-nm");
          if (nm && nm.textContent === "VENOM") {
            const ds = card.querySelector(".rc-ds");
            if (ds) ds.textContent = SAW_VENOM_DESC;
          }
        }
        return r;
      };
    }

    /* a saved Shredder is restored after this mod adds the registry entry.
       Base save loading runs before mods, so it discarded a char it did not
       recognise yet — read the raw save and put the warden back. */
    try {
      if (Meta && Meta.char === "shredder") Meta.unlocked["char:shredder"] = true;
      else {
        const raw = localStorage.getItem("runegun.meta.v2");
        if (raw) {
          const d = JSON.parse(raw) || {};
          if (d.char === "shredder") {
            Meta.char = "shredder";
            Meta.unlocked["char:shredder"] = true;
          }
        }
      }
    } catch (e) {}

    try { ModAPI.log("SHREDDER armed — the void-saw is in the vault", "log"); } catch (e) {}
  });
})();
