#!/usr/bin/env node
/*
Le badge « Certifié », dans le vrai lanceur, sur une famille inventée (les
Valombre des vidéos).

  node desktop/e2e/certification.mjs [--python python3] [--captures dossier]

Vérifie : certifier une fiche et retirer le badge, à la souris et au clavier ;
la carte dorée et le sceau dans l'arbre, le graphique relationnel et « Tout
l'arbre » ; la question posée quand une information a changé ; l'attribut
technique caché ; les fiches notées « OK » certifiées d'un coup, puis annulées ;
la couleur des cartes certifiées, changée partout ; le badge encore là après un
export GEDCOM rouvert. Environ une minute.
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
  arg("--captures", path.join(ROOT, "docs", "captures", "certification"))
);

function check(condition, message) {
  if (!condition) throw new Error(message);
  console.log(`  OK  ${message}`);
}

async function main() {
  fs.mkdirSync(SHOTS, { recursive: true });
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "racines-certifie-"));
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
  const shoot = async (name) => {
    // sans le message du bas ni la souris sur une carte
    await page.mouse.move(700, 5);
    await page.waitForTimeout(600);
    await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
  };
  const go = async (route) => {
    await page.evaluate((r) => {
      window.history.pushState({}, "", r);
      window.dispatchEvent(new PopStateEvent("popstate"));
    }, route);
    await page.waitForTimeout(900);
  };
  const people = async () => {
    const { data } = await api(page, "GET", "/api/people/");
    return Object.fromEntries(data.map((p) => [p.primary_name.first_name, p]));
  };
  const badge = () =>
    page
      .locator("grampsjs-view-person racines-certification-badge")
      .filter({ visible: true });
  const open = async (name) => {
    await go(`/person/${(await people())[name].gramps_id}`);
    await badge().locator("#certify, .band").waitFor();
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
      band: getComputedStyle(n.querySelector(".person-card rect")).fill,
      seal: n.querySelector(".certified-seal")?.dataset.state ?? "",
    }));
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
  const GOLD = "rgb(253, 240, 196)";
  const BLUE = "rgb(219, 232, 251)";
  const CERTIFICATIONS = "/api/racines/certifications";

  try {
    await page.goto(`${launcher.base}/`);
    await page.getByText("Passer la visite").click({ timeout: 60000 });
    check((await importTree(gedcom())) === 201, "la famille est dans l’arbre");
    await page.goto(`${launcher.base}/`);
    await page.waitForTimeout(1000);

    console.log("Certifier une fiche");
    await open("Claire");
    await shoot("01-a-certifier");
    await badge().locator("#certify").click();
    await waitForText(page, "Fiche certifiée : le sceau est dans l’arbre.");
    await badge().locator('.band[data-state="certified"]').waitFor();
    await page.waitForTimeout(5000);
    await shoot("02-fiche-certifiee");
    let text = await pageText(page);
    check(
      /Informations sûres à 100 %, le \d+(er)? \S+ \d{4}\./.test(text),
      "la fiche dit qu’elle est certifiée, et depuis quand"
    );
    check(!/\[v1/.test(text), "l’attribut technique n’est pas montré");
    for (const name of ["Jeanne", "Antoine", "Léa"]) {
      await open(name);
      await badge().locator("#certify").focus();
      await page.keyboard.press("Enter");
      await badge().locator('.band[data-state="certified"]').waitFor();
    }
    check(true, "au clavier aussi");

    console.log("Dans l’arbre");
    const before = (await people()).Claire;
    await go(`/tree/ancestor/${before.gramps_id}`);
    await node("Claire").waitFor();
    const [claire, julien] = [await card("Claire"), await card("Jeanne")];
    check(
      claire.fill === GOLD && claire.seal === "certified",
      "la carte est dorée, avec le sceau"
    );
    check(julien.seal === "certified", "sa parente certifiée aussi");
    const others = await page
      .locator(".person-box")
      .filter({ visible: true })
      .evaluateAll(
        (all, gold) =>
          all.filter((b) => getComputedStyle(b).fill !== gold).length,
        GOLD
      );
    check(others > 0, `les ${others} autres cartes n’ont pas changé`);
    check(claire.band !== GOLD, "la bande de couleur est restée");
    await shoot("03-arbre");
    await page.locator("md-fab").filter({ visible: true }).first().click();
    await node("Claire").locator(".add-person-btn").waitFor();
    const overlap = await node("Claire").evaluate((n) => {
      const seal = n.querySelector(".certified-seal").getBoundingClientRect();
      return [
        ...n.querySelectorAll(".add-person-btn, .add-relative-btn .disc"),
      ].some((b) => {
        const r = b.getBoundingClientRect();
        return !(
          r.right < seal.left ||
          r.left > seal.right ||
          r.bottom < seal.top ||
          r.top > seal.bottom
        );
      });
    });
    check(!overlap, "en modification, le sceau ne touche aucun « + »");
    await shoot("04-arbre-en-modification");
    await page.locator("#button-close").filter({ visible: true }).click();
    await go(`/tree/relationship/${before.gramps_id}`);
    await node("Claire").waitFor();
    await page.waitForTimeout(800);
    check(
      (await card("Claire")).fill === GOLD,
      "dans le graphique relationnel aussi"
    );
    await shoot("05-graphique-relationnel");

    console.log("Dans « Tout l’arbre »");
    await go("/arbre-complet");
    const view = page.locator("racines-view-full-tree");
    await view.locator("#search").waitFor();
    await page.waitForTimeout(800);
    const goldPixels = (color = [253, 240, 196]) =>
      view.locator("#page").evaluate((canvas, [r, g, b]) => {
        const { data } = canvas
          .getContext("2d")
          .getImageData(0, 0, canvas.width, canvas.height);
        let n = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i] === r && data[i + 1] === g && data[i + 2] === b) n += 1;
        }
        return n;
      }, color);
    check((await goldPixels()) > 2000, "les cartes certifiées sont dorées");
    await shoot("06-tout-l-arbre");
    await view.locator("#search").fill("Claire");
    await view.locator("#result-0").click();
    await waitForText(page, "Voir la fiche");
    check(
      (await view.locator(".panel .certified-line").textContent()).includes(
        "Fiche certifiée"
      ),
      "la carte de la personne le dit aussi"
    );
    await shoot("07-tout-l-arbre-personne");

    console.log("Une information change");
    const birth = [];
    for (const ref of before.event_ref_list) {
      const { data } = await api(page, "GET", `/api/events/${ref.ref}`);
      if (data.type === "Birth") birth.push(data);
    }
    const [event] = birth;
    const moved = { ...event.date, dateval: [...event.date.dateval] };
    moved.dateval[2] += 1;
    await api(page, "PUT", `/api/events/${event.handle}`, {
      ...event,
      date: moved,
    });
    await page.evaluate(() =>
      window.dispatchEvent(new CustomEvent("db:changed"))
    );
    await open("Claire");
    await badge().locator('.band[data-state="to-check"]').waitFor();
    text = await pageText(page);
    check(
      /Depuis, ceci a changé : la naissance\./.test(text),
      "Racines propose de revérifier, et dit ce qui a changé"
    );
    await shoot("08-a-reverifier");
    await go(`/tree/ancestor/${before.gramps_id}`);
    await node("Claire").waitFor();
    const stale = await card("Claire");
    check(
      stale.seal === "to-check" && stale.fill !== GOLD,
      "dans l’arbre, la carte n’est plus dorée et le sceau est vide"
    );
    await shoot("09-arbre-a-reverifier");
    await open("Claire");
    await badge().locator("#confirm").click();
    await badge().locator('.band[data-state="certified"]').waitFor();
    check(true, "« Tout est sûr » certifie de nouveau");

    console.log("Retirer, modifier");
    await open("Léa");
    await badge().locator("#remove").click();
    await badge().locator("#certify").waitFor();
    check(
      !(await people()).Léa.attribute_list.length,
      "« Retirer le badge » ne laisse rien sur la fiche"
    );
    await open("Claire");
    await page
      .locator("grampsjs-view-person md-fab")
      .filter({ visible: true })
      .click();
    await page.waitForTimeout(600);
    check(
      !(await badge().locator(".buttons").count()),
      "pas de bouton pendant qu’on modifie la fiche"
    );
    check(!/\[v1/.test(await pageText(page)), "attribut caché là aussi");
    await page.locator("#button-close").filter({ visible: true }).click();

    console.log("Les fiches notées « OK »");
    for (const name of ["Julien", "Michel"]) {
      const person = (await people())[name];
      const [surname, ...more] = person.primary_name.surname_list;
      await api(page, "PUT", `/api/people/${person.handle}`, {
        ...person,
        primary_name: {
          ...person.primary_name,
          surname_list: [
            { ...surname, surname: `${surname.surname} OK` },
            ...more,
          ],
        },
      });
    }
    await page.evaluate(() =>
      window.dispatchEvent(new CustomEvent("db:changed"))
    );
    await go("/plus-outils");
    await page.locator('a.r-tile[href="/certifiees"]').click();
    const screen = page.locator("racines-view-certified");
    await screen.locator("#certify-all").waitFor();
    // le message « Badge retiré. » a le temps de partir
    await page.waitForTimeout(4500);
    await shoot("12-fiches-certifiees");
    const sealed = async () =>
      Object.keys((await api(page, "GET", CERTIFICATIONS)).data.people).length;
    const count = await sealed();
    await screen.locator("#certify-all").click();
    await screen.locator("#confirm-all").click();
    await screen.locator("#undo").waitFor();
    check((await sealed()) === count + 2, "certifiées d’un coup");
    await screen.locator("#undo").click();
    await waitForText(page, "C’est annulé");
    check((await sealed()) === count, "« Annuler » retire ces badges");

    console.log("Une autre couleur");
    await screen.locator('[data-key="bleu"]').click();
    await shoot("13-couleur-au-choix");
    await go(`/tree/ancestor/${before.gramps_id}`);
    await node("Claire").waitFor();
    check((await card("Claire")).fill === BLUE, "la carte est bleue");
    await shoot("14-arbre-bleu");
    await page
      .locator("md-filled-tonal-button.racines-customize", {
        hasText: "Personnaliser",
      })
      .filter({ visible: true })
      .click();
    const choice = page.locator("racines-tree-style racines-certified-color");
    check(
      (await choice.locator('[aria-checked="true"]').textContent()).includes(
        "Bleu"
      ),
      "« Personnaliser » montre la même couleur"
    );
    await page.waitForTimeout(500);
    await shoot("15-personnaliser");
    await page.keyboard.press("Escape");
    await page.reload();
    await node("Claire").waitFor();
    await page.waitForTimeout(800);
    check((await card("Claire")).fill === BLUE, "et elle est gardée");
    await go("/arbre-complet");
    await page.waitForTimeout(1200);
    check(
      (await goldPixels([219, 232, 251])) > 2000 && !(await goldPixels()),
      "dans « Tout l’arbre » aussi"
    );
    await go("/certifiees");
    await screen.locator('[data-key="or"]').click();

    console.log("Thème sombre");
    await page.locator("racines-theme-toggle button").first().click();
    await page.waitForTimeout(600);
    await open("Claire");
    await shoot("10-fiche-sombre");
    await go(`/tree/ancestor/${before.gramps_id}`);
    await node("Claire").waitFor();
    await shoot("11-arbre-sombre");

    console.log("Dans un fichier GEDCOM");
    const exported = await page.evaluate(async () => {
      const response = await fetch("/api/exporters/ged/file", {
        headers: {
          Authorization: `Bearer ${localStorage.getItem("access_token")}`,
        },
      });
      return response.text();
    });
    await api(page, "POST", "/api/racines/trees", { name: "Copie" }).then(
      ({ data }) =>
        page.evaluate((tokens) => {
          localStorage.setItem("access_token", tokens.access_token);
          localStorage.setItem("refresh_token", tokens.refresh_token);
        }, data.tokens)
    );
    await importTree(exported);
    const { data: copy } = await api(page, "GET", CERTIFICATIONS);
    check(
      Object.keys(copy.people).length === 3 &&
        Object.values(copy.people).every((p) => p.date && !p.changed.length),
      "les trois badges sont dans le fichier exporté, rien à revérifier"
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
