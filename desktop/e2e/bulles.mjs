#!/usr/bin/env node
/*
Le clic droit sur une bulle de l'arbre et la suppression d'une personne, dans
le vrai lanceur, sur une famille inventée (les Valombre des vidéos).

  node desktop/e2e/bulles.mjs [--python python3] [--captures dossier]

Vérifie : changer la couleur d'une bulle, à la souris et au clavier ; modifier
ce qu'elle dit sans quitter l'arbre ; choisir ce que toutes les bulles
affichent ; donner une couleur à toutes les bulles certifiées, et une autre à
toutes les autres ; les mêmes couleurs dans « Tout l'arbre » et sur papier ; supprimer
une personne depuis l'arbre, depuis sa fiche et depuis la corbeille, avec ses
conséquences, et l'annuler ; un aller-retour GEDCOM. Environ une minute.
*/

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  ROOT,
  api,
  arg,
  loadPlaywright,
  pageText,
  startLauncher,
  stopLauncher,
  waitForText,
} from "./outils.mjs";
import { gedcom } from "../../tools/videos/lib/famille.mjs";

const python = arg("--python", process.env.RACINES_PYTHON || "python3");
const SHOTS = path.resolve(
  arg("--captures", path.join(ROOT, "docs", "captures", "bulles"))
);
const COLORS = {
  bleu: "rgb(219, 232, 251)",
  rose: "rgb(251, 221, 232)",
  vert: "rgb(220, 240, 211)",
  violet: "rgb(233, 224, 250)",
  turquoise: "rgb(208, 239, 238)",
  or: "rgb(253, 240, 196)",
};

function check(condition, message) {
  if (!condition) throw new Error(message);
  console.log(`  OK  ${message}`);
}

async function main() {
  fs.mkdirSync(SHOTS, { recursive: true });
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "racines-bulles-"));
  const launcher = await startLauncher(dataDir, python);
  const browser = await loadPlaywright().chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 1366, height: 768 },
    deviceScaleFactor: 2,
    locale: "fr-FR",
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error" && !/Failed to load resource/.test(m.text()))
      errors.push(m.text());
  });
  const shoot = async (name) => {
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
  };
  const go = async (route) => {
    await page.evaluate((r) => {
      window.history.pushState({}, "", r);
      window.dispatchEvent(new PopStateEvent("popstate"));
    }, route);
    await page.waitForTimeout(700);
  };
  const people = async () => {
    const { data } = await api(page, "GET", "/api/people/");
    return Object.fromEntries(data.map((p) => [p.primary_name.first_name, p]));
  };
  const until = async (what, message) => {
    for (let i = 0; i < 50; i += 1) {
      if (await what()) return check(true, message);
      await page.waitForTimeout(150);
    }
    return check(false, message);
  };
  const node = (name) =>
    page
      .locator(".person-node, .node.person")
      .filter({ visible: true })
      .filter({
        has: page.locator(".person-card text", {
          hasText: new RegExp(`^${name}$`),
        }),
      })
      .first();
  const card = (name) =>
    node(name).evaluate((n) => ({
      fill: getComputedStyle(n.querySelector(".person-box")).fill,
      height: n.querySelector(".person-box").getAttribute("height"),
      texts: [...n.querySelectorAll(".person-card text")].map(
        (t) => t.textContent
      ),
    }));
  const visible = (selector) => page.locator(selector).filter({ visible: true });
  const menu = visible("racines-bubble-tools #menu");
  const rightClick = async (name) => {
    await node(name)
      .locator(".person-card")
      .click({ button: "right", position: { x: 130, y: 60 } });
    await menu.waitFor();
  };
  const importTree = (text) =>
    page.evaluate(async (content) => {
      const body = new FormData();
      body.append("file", new Blob([content]), "valombre.ged");
      body.append("if_not_empty", "add");
      const response = await fetch("/api/racines/gedcom/import", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${localStorage.getItem("access_token")}`,
        },
        body,
      });
      return response.status;
    }, text);
  const pixels = (rgb) =>
    page.locator("racines-view-full-tree #page").evaluate((canvas, [r, g, b]) => {
      const { data } = canvas
        .getContext("2d")
        .getImageData(0, 0, canvas.width, canvas.height);
      let n = 0;
      for (let i = 0; i < data.length; i += 4)
        if (data[i] === r && data[i + 1] === g && data[i + 2] === b) n += 1;
      return n;
    }, rgb.match(/\d+/g).map(Number));
  const dialog = visible("racines-delete-person md-dialog");

  const undo = async () => {
    await dialog.waitFor({ state: "detached" });
    await page
      .locator("#app-snackbar")
      .getByRole("button", { name: "Annuler" })
      .click();
  };

  try {
    await page.goto(`${launcher.base}/`);
    await page.getByText("Passer la visite").click({ timeout: 60000 });
    check((await importTree(gedcom())) === 201, "la famille est dans l’arbre");
    await page.goto(`${launcher.base}/`);
    await page.waitForTimeout(1000);
    const family = await people();
    const claire = family.Claire.gramps_id;

    console.log("La couleur d’une bulle");
    await go(`/tree/ancestor/${claire}`);
    await node("Claire").waitFor();
    const plain = await card("Michel");
    await rightClick("Michel");
    const box = await menu.boundingBox();
    check(
      box.x >= 0 && box.y >= 0 && box.x + box.width <= 1366 && box.y + box.height <= 768,
      "le clic droit ouvre un menu, entier à l’écran"
    );
    const small = await menu
      .locator("button")
      .evaluateAll((all) =>
        all.filter((b) => b.getBoundingClientRect().height < 44).length
      );
    check(!small, "tous ses boutons se visent sans peine (44 pixels)");
    await shoot("01-menu");
    check(
      !(await menu.locator('[data-color="or"]').count()),
      "l’or des fiches certifiées n’est pas proposé"
    );
    await menu.locator('[data-color="bleu"]').click();
    await until(
      async () => (await card("Michel")).fill === COLORS.bleu,
      "la bulle devient bleue tout de suite"
    );
    check(!(await menu.count()), "le menu se ferme");
    await rightClick("Jeanne");
    await menu.locator('[data-color="rose"]').click();
    await rightClick("Philomène").catch(() => {});
    await page.keyboard.press("Escape");
    check(!(await menu.count()), "« Échap » ferme le menu");
    await rightClick("Michel");
    await page.mouse.click(700, 740);
    check(!(await menu.count()), "un clic à côté aussi");

    console.log("Au clavier");
    await page.locator("#selected-person").filter({ visible: true }).focus();
    await page.keyboard.press("Shift+F10");
    await menu.waitFor();
    for (const key of ["ArrowDown", "ArrowRight", "ArrowRight", "ArrowRight"])
      await page.keyboard.press(key);
    const chosen = await menu.evaluate((m) => m.getRootNode().activeElement.dataset.color);
    check(Boolean(chosen), `les flèches vont d’une couleur à l’autre (${chosen})`);
    await page.keyboard.press("Enter");
    await until(
      async () => (await card("Claire")).fill !== plain.fill,
      "« Entrée » choisit la couleur"
    );
    await rightClick("Claire");
    await menu.locator('[data-color=""]').click();
    await until(
      async () => (await card("Claire")).fill === plain.fill,
      "« Comme les autres » retire la couleur"
    );

    console.log("Toutes les certifiées, toutes les autres");
    const certified = await api(
      page,
      "PUT",
      `/api/racines/people/${family.Lucien.handle}/certification`
    );
    check(certified.status === 200, "certifier pendant qu’une couleur s’enregistre");
    await page.reload();
    await node("Lucien").waitFor();
    await until(
      async () => (await card("Lucien")).fill === COLORS.or,
      "une bulle certifiée est dorée"
    );
    await rightClick("Claire");
    check(
      !(await menu.locator('#plain [data-key="or"]').count()),
      "les non certifiées ne peuvent pas prendre la couleur des certifiées"
    );
    await menu.locator('#plain [data-key="violet"]').click();
    await until(
      async () =>
        (await card("Claire")).fill === COLORS.violet &&
        (await card("Émile")).fill === COLORS.violet,
      "toutes les non certifiées deviennent violettes"
    );
    check(
      (await card("Lucien")).fill === COLORS.or &&
        (await card("Michel")).fill === COLORS.bleu &&
        (await card("Jeanne")).fill === COLORS.rose,
      "la certifiée et les bulles coloriées une par une gardent leur couleur"
    );
    await rightClick("Lucien");
    check(
      !(await menu.locator('#certified [data-key="violet"]').count()),
      "les certifiées ne peuvent pas prendre celle des autres"
    );
    await shoot("13-couleurs-communes");
    await menu.locator('#certified [data-key="turquoise"]').click();
    await until(
      async () => (await card("Lucien")).fill === COLORS.turquoise,
      "les certifiées prennent une autre couleur"
    );
    await page.mouse.move(700, 5);
    await shoot("14-deux-couleurs");
    await page.reload();
    await node("Lucien").waitFor();
    await until(
      async () =>
        (await card("Lucien")).fill === COLORS.turquoise &&
        (await card("Claire")).fill === COLORS.violet,
      "les deux couleurs sont gardées"
    );
    await page
      .locator("md-filled-tonal-button.racines-customize", {
        hasText: "Personnaliser",
      })
      .filter({ visible: true })
      .click();
    const common = visible("racines-tree-style racines-plain-color");
    check(
      (await common.locator('[aria-checked="true"]').textContent()).includes("Violet"),
      "« Personnaliser » les montre aussi"
    );
    await common.scrollIntoViewIfNeeded();
    await shoot("15-personnaliser");
    await page.keyboard.press("Escape");
    await go(`/imprimer/${claire}/ancetres`);
    const onPaper = (rgb) =>
      page.locator("racines-view-print .sheet rect").evaluateAll(
        (all, color) => all.filter((r) => getComputedStyle(r).fill === color).length,
        rgb
      );
    await until(
      async () =>
        (await onPaper(COLORS.turquoise)) === 1 && (await onPaper(COLORS.rose)) === 1,
      "sur papier, la certifiée et la bulle rose ont leur couleur"
    );
    check((await onPaper(COLORS.violet)) > 2, "et les autres la leur");
    await go("/arbre-complet");
    await page.locator("racines-view-full-tree #search").waitFor();
    await until(
      async () =>
        (await pixels(COLORS.violet)) > 2000 &&
        (await pixels(COLORS.turquoise)) > 1000,
      "« Tout l’arbre » a les deux couleurs"
    );
    await shoot("16-tout-l-arbre-deux-couleurs");
    await go(`/tree/ancestor/${claire}`);
    await rightClick("Claire");
    await menu.locator('#plain [data-key=""]').click();
    await rightClick("Lucien");
    await menu.locator('#certified [data-key="or"]').click();
    await until(
      async () =>
        (await card("Claire")).fill === plain.fill &&
        (await card("Lucien")).fill === COLORS.or,
      "les couleurs de départ reviennent"
    );

    console.log("Ce que dit une bulle");
    await rightClick("Michel");
    await menu.locator("#edit").click();
    const editor = visible("racines-bubble-editor md-dialog");
    await editor.waitFor();
    await editor.locator("#given input").fill("Michel Auguste");
    await editor.locator("#text input").fill("Papi Michou");
    await shoot("02-modifier");
    await editor.locator("#save").click();
    await node("Michel Auguste").waitFor();
    let michel = await card("Michel Auguste");
    check(
      michel.texts.includes("Papi Michou") && michel.fill === COLORS.bleu,
      "le prénom et le petit texte sont dans la bulle, toujours bleue"
    );
    const saved = (await people())["Michel Auguste"];
    check(
      saved.event_ref_list.length === family.Michel.event_ref_list.length &&
        saved.change !== family.Michel.change,
      "sa naissance n’a pas bougé"
    );
    await rightClick("Michel Auguste");
    await menu.locator("#edit").click();
    await editor.locator("#birth-date").waitFor();
    await editor.locator("#birth-date .year input").first().fill("1949");
    await editor.locator("#save").click();
    await until(
      async () => (await card("Michel Auguste")).texts.join().includes("1949"),
      "une date corrigée change la bulle"
    );

    console.log("Ce que toutes les bulles affichent");
    await rightClick("Michel Auguste");
    await menu.locator("#choose-content").click();
    const content = visible("racines-bubble-tools #content");
    await content.waitFor();
    for (const key of ["birthPlace", "deathPlace", "occupation"])
      await content.locator(`[data-key="${key}"]`).click();
    await shoot("03-contenu");
    await content.locator("#content-done").click();
    await page.waitForTimeout(700);
    michel = await card("Michel Auguste");
    check(
      michel.texts.some((t) => t.endsWith("Vienne")) &&
        michel.texts.includes("Menuisier") &&
        Number(michel.height) > 90,
      "le lieu et la profession sont là, la bulle a grandi"
    );
    const overlap = await visible(".person-box").evaluateAll((all) => {
      const boxes = all.map((b) => b.getBoundingClientRect());
      return boxes.some((a, i) =>
        boxes.some(
          (b, j) =>
            j > i &&
            a.left < b.right &&
            b.left < a.right &&
            a.top < b.bottom &&
            b.top < a.bottom
        )
      );
    });
    check(!overlap, "aucune bulle n’en couvre une autre");
    await page.mouse.move(700, 5);
    await shoot("04-arbre");
    await go(`/tree/relationship/${claire}`);
    await node("Michel Auguste").waitFor();
    check(
      (await card("Michel Auguste")).fill === COLORS.bleu,
      "la même bulle dans le graphique relationnel"
    );
    await rightClick("Claire");
    await page.keyboard.press("Escape");
    check(true, "le même menu aussi");
    await page.mouse.move(700, 5);
    await shoot("05-graphique-relationnel");

    console.log("Dans « Tout l’arbre »");
    await go("/arbre-complet");
    const view = page.locator("racines-view-full-tree");
    await view.locator("#search").waitFor();
    await page.waitForTimeout(700);
    check((await pixels(COLORS.bleu)) > 1000, "la bulle bleue y est bleue");
    await view.locator("#search").fill("Berthe");
    await view.locator("#result-0").click();
    await view.locator("#btn-more").click();
    await menu.waitFor();
    await menu.locator('[data-color="vert"]').click();
    await until(
      async () => (await pixels(COLORS.vert)) > 1000,
      "on y change aussi les couleurs"
    );
    const place = await view.locator("#page").evaluate((canvas) => {
      const box = canvas.getBoundingClientRect();
      return { x: box.width / 2 - 162, y: box.height / 2 };
    });
    await view
      .locator("#page")
      .click({ button: "right", position: place });
    await menu.waitFor();
    check(
      (await menu.locator(".name").textContent()).includes("Berthe"),
      "le clic droit vise la bonne personne"
    );
    await shoot("06-tout-l-arbre");
    await page.keyboard.press("Escape");

    console.log("Supprimer depuis l’arbre");
    await go(`/tree/ancestor/${claire}`);
    await node("Michel Auguste").waitFor();
    await rightClick("Michel Auguste");
    await menu.locator("#remove").click();
    await dialog.waitFor();
    await page.waitForTimeout(400);
    const focused = await dialog.evaluate((d) => d.getRootNode().activeElement?.id);
    check(focused === "keep", "le bouton prêt à servir est « Annuler »");
    const text = (await dialog.textContent()).replace(/\s+/g, " ");
    for (const expected of [
      "Supprimer VALOMBRE Michel Auguste ?",
      "Parents : VALOMBRE Lucien, TILLEUX Jeanne",
      "Conjoint : ASTERNE Françoise",
      "Enfants : VALOMBRE Claire, VALOMBRE Antoine",
      "ne seront plus reliées au reste de l’arbre",
      "Annuler",
    ])
      check(text.includes(expected), `les conséquences disent « ${expected} »`);
    await shoot("07-supprimer");
    await dialog.locator("#keep").click();
    await dialog.waitFor({ state: "detached" });
    check("Michel Auguste" in (await people()), "« Annuler » ne supprime rien");
    await rightClick("Michel Auguste");
    await menu.locator("#remove").click();
    await dialog.locator("#confirm-delete").click();
    await waitForText(page, "VALOMBRE Michel Auguste n’est plus dans l’arbre.");
    await until(
      async () => !(await node("Michel Auguste").count()),
      "sa bulle disparaît de l’arbre"
    );
    await shoot("08-supprimee");
    check(
      (await api(page, "GET", "/api/racines/backup/list")).data &&
        JSON.stringify(
          (await api(page, "GET", "/api/racines/backup/list")).data
        ).includes("avant-suppression-fiche"),
      "une sauvegarde a été faite avant"
    );
    await undo();
    await node("Michel Auguste").waitFor();
    check(
      (await card("Michel Auguste")).texts.includes("Papi Michou"),
      "« Annuler » remet tout en place"
    );

    console.log("Supprimer la personne de départ");
    const home = (id) =>
      page.evaluate((grampsId) => {
        const { appState } = document.querySelector("gramps-js");
        if (grampsId) appState.updateSettings({ homePerson: grampsId }, true);
        return appState.settings.homePerson;
      }, id);
    await home(claire);
    await rightClick("Claire");
    await menu.locator("#remove").click();
    await dialog.waitFor();
    check(
      /personne de départ de l’arbre : MONTBRUME Julien la remplacera/.test(
        await dialog.textContent()
      ),
      "Racines dit qui la remplace"
    );
    await dialog.locator("#confirm-delete").click();
    await node("Julien").waitFor();
    check(
      page.url().includes((await people()).Julien.gramps_id),
      "l’arbre va à son conjoint"
    );
    await undo();
    await until(
      async () =>
        page.url().endsWith(claire) && (await home()) === claire,
      "« Annuler » y ramène, et la personne de départ revient"
    );

    console.log("Supprimer depuis la fiche");
    await go(`/person/${(await people()).Antoine.gramps_id}`);
    const sheet = visible("grampsjs-person");
    await sheet.locator("md-filled-tonal-button.danger").scrollIntoViewIfNeeded();
    await shoot("09-fiche");
    await sheet.locator("md-filled-tonal-button.danger").click();
    await dialog.waitFor();
    await shoot("10-fiche-supprimer");
    await dialog.locator("#confirm-delete").click();
    await waitForText(page, "VALOMBRE Antoine n’est plus dans l’arbre.");
    check(!("Antoine" in (await people())), "la personne est supprimée");
    await undo();
    await until(
      async () => /person\//.test(page.url()) && (await pageText(page)).includes("Antoine"),
      "« Annuler » ramène à sa fiche"
    );
    await visible("grampsjs-view-person md-fab").click();
    await visible("#button-delete").click();
    await dialog.waitFor();
    check(true, "la corbeille, pendant qu’on modifie, pose la même question");
    await dialog.locator("#keep").click();
    await dialog.waitFor({ state: "detached" });
    await visible("#button-close").click();
    await go(`/person/${(await people())["Michel Auguste"].gramps_id}`);
    await page.waitForTimeout(500);
    check(
      !/Couleur de la bulle|Texte de la bulle/.test(await pageText(page)),
      "les attributs techniques ne sont pas montrés"
    );

    console.log("Thème sombre");
    await page.locator("racines-theme-toggle button").first().click();
    await go(`/tree/ancestor/${claire}`);
    await node("Claire").waitFor();
    await rightClick("Claire");
    await shoot("11-sombre");
    await page.keyboard.press("Escape");
    await rightClick("Lucien");
    await menu.locator("#remove").click();
    await dialog.waitFor();
    await shoot("12-sombre-supprimer");
    await dialog.locator("#keep").click();

    console.log("Dans un fichier GEDCOM");
    const exported = await page.evaluate(async () => {
      const response = await fetch("/api/exporters/ged/file", {
        headers: {
          Authorization: `Bearer ${localStorage.getItem("access_token")}`,
        },
      });
      return response.text();
    });
    const { data } = await api(page, "POST", "/api/racines/trees", { name: "Copie" });
    await page.evaluate((tokens) => {
      localStorage.setItem("access_token", tokens.access_token);
      localStorage.setItem("refresh_token", tokens.refresh_token);
    }, data.tokens);
    await importTree(exported);
    const copy = Object.values(
      (await api(page, "GET", "/api/racines/bubbles")).data.people
    );
    check(
      copy.filter((b) => b.color).length === 3 &&
        copy.some((b) => b.text === "Papi Michou"),
      "les couleurs et le petit texte sont dans le fichier exporté"
    );
    check(!errors.length, `aucune erreur dans la page ${errors.join(" ; ")}`);
  } catch (e) {
    await shoot("erreur").catch(() => {});
    throw e;
  } finally {
    await browser.close();
    await stopLauncher(launcher, dataDir);
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
