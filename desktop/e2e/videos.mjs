#!/usr/bin/env node
/*
Les vidéos tutoriels dans le vrai lanceur : « Aide » propose celles de l'écran
affiché, elles se lisent dans Racines sans Internet, et s'arrêtent quand on
quitte l'écran.

  node desktop/e2e/videos.mjs [--python python3] [--captures dossier] [--keep]
*/

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  ROOT,
  arg,
  loadPlaywright,
  startLauncher,
  stopLauncher,
  waitForText,
} from "./outils.mjs";

const python = arg("--python", process.env.RACINES_PYTHON || "python3");
const keep = process.argv.includes("--keep");
const SHOTS = path.resolve(
  arg("--captures", path.join(os.tmpdir(), "captures-videos"))
);
const IDS = fs
  .readdirSync(path.join(ROOT, "tools/videos/scenarios"))
  .filter((f) => f.endsWith(".mjs"))
  .map((f) => path.basename(f, ".mjs"))
  .sort();

function check(condition, message) {
  if (!condition) throw new Error(message);
  console.log(`  OK  ${message}`);
}

async function main() {
  fs.mkdirSync(SHOTS, { recursive: true });
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "racines-videos-"));
  const launcher = await startLauncher(dataDir, python);
  const browser = await loadPlaywright().chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 1366, height: 768 },
    locale: "fr-FR",
  });
  const page = await context.newPage();
  const problems = [];
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("request", (r) => {
    const url = new URL(r.url());
    if (url.protocol.startsWith("http") && url.origin !== launcher.base)
      problems.push(`appel à Internet : ${r.url()}`);
  });
  page.on("response", (r) => {
    if (r.url().includes("/videos/") && r.status() >= 400)
      problems.push(`${r.status()} ${r.url()}`);
  });
  const shoot = (name) =>
    page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
  const visible = (locator) => locator.filter({ visible: true }).first();
  const frame = page.frameLocator("racines-view-videos iframe");
  const help = () =>
    visible(page.locator("racines-help-button md-text-button")).click();
  const link = (name) =>
    visible(page.locator("racines-help-button .videos a", { hasText: name }));
  // la vidéo avance : elle est vraiment décodée
  const plays = (id) =>
    frame.locator("video").evaluate(
      (video, wanted) =>
        new Promise((resolve) => {
          const limit = Date.now() + 15000;
          const look = () => {
            const ok = video.src.endsWith(`/${wanted}.mp4`);
            if (video.error) resolve(video.error.message || "illisible");
            else if (ok && video.currentTime > 0.2 && !video.paused)
              resolve("");
            else if (Date.now() > limit)
              resolve(`immobile (${video.src}, ${video.currentTime} s)`);
            else setTimeout(look, 100);
          };
          look();
        }),
      id
    );
  const plays1 = async (id, message) => {
    const trouble = await plays(id);
    check(!trouble, trouble ? `${message} : ${trouble}` : message);
  };

  try {
    await page.goto(`${launcher.base}/`);
    await page.getByText("Passer la visite").click({ timeout: 60000 });
    await waitForText(page, "Sauvegarder maintenant");

    console.log("Le bouton « Aide »");
    await help();
    await link("Toutes les vidéos").waitFor();
    await page.waitForTimeout(600);
    await shoot("1-aide-accueil");
    check(
      await link("Découvrir l’écran").isVisible(),
      "l’accueil propose « Découvrir l’écran »"
    );
    await link("Découvrir l’écran").click();
    await frame.locator("h1", { hasText: "Découvrir l’écran" }).waitFor();
    check(
      page.url().endsWith("/apprendre/02-decouvrir-l-ecran"),
      "la vidéo s’ouvre dans Racines"
    );
    await plays1("02-decouvrir-l-ecran", "elle démarre toute seule");
    await page.waitForTimeout(3000);
    await shoot("2-lecture");
    const box = await page
      .locator("racines-view-videos iframe")
      .evaluate((f) => {
        const r = f.getBoundingClientRect();
        const d = f.contentDocument.documentElement;
        return {
          top: r.top,
          bottom: r.bottom,
          side: d.scrollWidth - d.clientWidth,
          page:
            document.documentElement.scrollHeight -
            document.documentElement.clientHeight,
        };
      });
    check(
      Math.abs(box.bottom - 768) < 2 && box.side <= 0 && box.page <= 1,
      `l’écran des vidéos remplit la fenêtre, sans double défilement (${JSON.stringify(
        box
      )})`
    );

    await frame.getByRole("button", { name: "Voir en grand" }).click();
    await frame
      .locator("video")
      .evaluate((v) => new Promise((r) => setTimeout(r, 800, v)));
    check(
      await frame
        .locator("html")
        .evaluate(
          (h) => h.ownerDocument.fullscreenElement?.tagName === "VIDEO"
        ),
      "« Voir en grand » remplit l’écran"
    );
    await frame
      .locator("html")
      .evaluate((h) => h.ownerDocument.exitFullscreen());

    console.log("Clair et sombre");
    const scheme = () =>
      frame.locator("html").evaluate((h) => getComputedStyle(h).colorScheme);
    const before = await scheme();
    await visible(page.locator("racines-theme-toggle button")).click();
    await page.waitForTimeout(500);
    const after = await scheme();
    check(
      before !== after && [before, after].sort().join() === "dark,light",
      `les vidéos suivent le thème (${before}, puis ${after})`
    );
    await shoot("3-autre-theme");
    await visible(page.locator("racines-theme-toggle button")).click();

    console.log("Quitter");
    await visible(page.locator("#button-back-home")).click();
    await waitForText(page, "Sauvegarder maintenant");
    check(
      (await page.locator("racines-view-videos iframe").count()) === 0,
      "« ← Accueil » arrête la vidéo"
    );

    console.log("Toutes les vidéos");
    await help();
    await link("Toutes les vidéos").click();
    await frame.locator(".liste button").first().waitFor();
    const count = await frame.locator(".liste button").count();
    check(count === IDS.length, `${count} vidéos dans la liste`);
    await shoot("4-toutes");
    for (const id of IDS) {
      await frame
        .locator(`.liste button:has(img[src="images/${id}.jpg"])`)
        .click();
      await plays1(id, `${id} se lit`);
    }
    // avancer dans la vidéo demande au serveur de répondre par morceaux
    const range = await page.evaluate(async (id) => {
      const r = await fetch(`/videos/${id}.mp4`, {
        headers: { Range: "bytes=1000-1999" },
      });
      return [r.status, (await r.arrayBuffer()).byteLength];
    }, IDS[3]);
    check(range.join() === "206,1000", "on peut avancer dans une vidéo");

    console.log("Plus d’outils, et sans arbre ouvert");
    await visible(page.getByRole("link", { name: /Plus d'outils/ })).click();
    await visible(
      page.getByRole("link", { name: /Apprendre en vidéo/ })
    ).click();
    await frame.locator(".liste button").first().waitFor();
    check(true, "la tuile « Apprendre en vidéo » ouvre la liste");
    await visible(page.getByRole("button", { name: "Fichier" })).click();
    await visible(page.getByText("Fermer cet arbre")).click();
    await waitForText(page, "Aucun arbre n’est ouvert");
    await help();
    await link("Ouvrir un autre arbre").click();
    await plays1(
      "18-ouvrir-un-autre-arbre",
      "sans arbre ouvert, les vidéos se lisent aussi"
    );
    await shoot("5-sans-arbre");
    await visible(
      page.locator("racines-home-button md-filled-tonal-button")
    ).click();
    await waitForText(page, "Aucun arbre n’est ouvert");
    check(true, "« ← Accueil » ramène au choix de l’arbre");
    check(
      !problems.length,
      `aucune erreur, aucun appel à Internet${
        problems.length ? ` : ${problems.join(" ; ")}` : ""
      }`
    );
    console.log("Terminé.");
  } catch (error) {
    await shoot("echec").catch(() => {});
    throw error;
  } finally {
    await browser.close();
    await stopLauncher(launcher, dataDir);
    if (!keep) fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
