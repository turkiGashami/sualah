import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import type { Role } from "@sualah/game-core";

const ROLE_BY_LABEL: Record<string, Role> = {
  العفريت: "ghoul",
  السعلاة: "siluwa",
  "المرّي": "seer",
  "العسّاس": "guard",
  الشاعر: "poet",
  "ابن الديرة": "villager",
};
const isMonster = (p: { role?: Role }) => p.role === "ghoul" || p.role === "siluwa";

// A full 7-player session (2 ghouls) driven to a team win (§13.6). Each player
// gets an isolated browser context → its own anonymous identity. The driver is
// REACTIVE: every tick it reads each phone's actual screen and acts on what's
// really there (no assumed model that could drift). Village always lynches a
// living monster, so the village wins. Both optional roles are on, and the same
// room then plays a rematch. Requires a live Supabase (functions
// deployed, anon sign-ins on, anon rate limit raised for repeated runs).

const N = 7;
const NAMES = Array.from({ length: N }, (_, i) => `لاعب${i + 1}`);

interface P {
  ctx: BrowserContext;
  page: Page;
  name: string;
  alive: boolean;
  role?: Role;
}

async function newPlayer(browser: Browser, code: string, name: string): Promise<P> {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(`/play/${code}`);
  // Dismiss the how-to-play intro overlay if it auto-shows (blocks the form).
  await page.getByRole("button", { name: "فهمت، يلّا نبدأ" }).click({ timeout: 8000 }).catch(() => {});
  const nameInput = page.getByPlaceholder("اسمك");
  await nameInput.fill(name);
  await page.getByRole("button", { name: "انضم" }).click();
  await expect(nameInput).toBeHidden({ timeout: 20_000 }); // join landed
  return { ctx, page, name, alive: true };
}

const bodyText = (page: Page) => page.innerText("body");
const isEnded = async (tv: Page) => (await tv.getByText(/فازت/).count()) > 0;
const snap = async (page: Page) =>
  (await bodyText(page)).replace(/\s+/g, " ").trim().slice(0, 90);

async function clickName(page: Page, name: string): Promise<void> {
  await page.getByRole("button", { name, exact: false }).first().click();
}
async function clickSkip(page: Page): Promise<void> {
  await page.getByRole("button", { name: "تخطّي" }).click();
}

// Read roles from the role-reveal cards (unambiguous labels).
async function detectAllRoles(players: P[]): Promise<void> {
  for (const p of players) {
    // The card's heading, not the body: taglines mention other roles.
    const heading = p.page.getByRole("heading", { level: 2, name: new RegExp(Object.keys(ROLE_BY_LABEL).join("|")) });
    await expect(heading).toBeVisible({ timeout: 25_000 });
    p.role = ROLE_BY_LABEL[(await heading.innerText()).trim()];
    p.alive = true;
  }
  // eslint-disable-next-line no-console
  console.log("roles:", players.map((p) => `${p.name}=${p.role}`).join(", "));
}

// One reactive pass: each living player acts on whatever its phone currently shows.
async function driveOnce(players: P[]): Promise<void> {
  for (const p of players) {
    if (!p.alive) continue;
    const t = await bodyText(p.page);

    if (/وضع الروح/.test(t)) {
      p.alive = false;
      continue;
    }
    if (/اختاروا ضحية|من تفحص|من تحمي/.test(t)) {
      // ghoul / seer / guard: act on the first available target
      const btn = p.page.locator(".grid button").first();
      if (await btn.count()) await btn.click().catch(() => {});
    } else if (/صوّت لطرد|إعادة التصويت/.test(t)) {
      if (isMonster(p)) {
        await clickSkip(p.page).catch(() => {});
      } else {
        const target = players.find((x) => x.alive && isMonster(x));
        if (target) await clickName(p.page, target.name).catch(() => clickSkip(p.page).catch(() => {}));
        else await clickSkip(p.page).catch(() => {});
      }
    }
    // role_reveal / dawn / discussion / execution: nothing to do (timers advance)
  }
}

test("a 7-player session plays to a team win", async ({ browser }) => {
  test.setTimeout(260_000);

  const hostCtx = await browser.newContext();
  const host = await hostCtx.newPage();
  await host.goto("/host?fast=1");
  const codeEl = host.getByTestId("room-code");
  await expect(codeEl).toBeVisible({ timeout: 20_000 });
  const code = (await codeEl.textContent())!.trim();
  expect(code).toHaveLength(4);

  const players: P[] = [];
  for (const name of NAMES) players.push(await newPlayer(browser, code, name));

  for (const role of ["السعلاة", "الشاعر"]) {
    await host.getByRole("switch", { name: role }).click();
    await expect(host.getByRole("switch", { name: role })).toHaveAttribute("aria-checked", "true");
  }

  await expect(host.getByRole("button", { name: "ابدأ اللعبة" })).toBeEnabled({ timeout: 25_000 });
  await host.getByRole("button", { name: "ابدأ اللعبة" }).click();

  const tv = await hostCtx.newPage();
  await tv.goto(`/tv/${code}`);

  await detectAllRoles(players);
  const dealt = players.map((p) => p.role).sort();
  expect(dealt).toEqual(["ghoul", "guard", "poet", "seer", "siluwa", "villager", "villager"]);
  await tv.getByText("اضغط لتسمع").click();

  for (let tick = 0; tick < 90 && !(await isEnded(tv)); tick++) {
    await driveOnce(players);
    if (tick % 5 === 0) {
      // eslint-disable-next-line no-console
      console.log(`tick ${tick} | tv: ${await snap(tv)} | aliveGhouls=${players.filter((p) => p.alive && isMonster(p)).length}`);
    }
    await tv.waitForTimeout(1500);
  }

  await expect(tv.getByText(/فازت/)).toBeVisible({ timeout: 30_000 });
  // eslint-disable-next-line no-console
  console.log("final:", await snap(tv));

  // The story of the game shows on the TV and every phone, dead or alive.
  await expect(tv.getByTestId("recap")).toContainText("المرّي");
  for (const p of players) await expect(p.page.getByTestId("recap")).toBeVisible();

  // ── Rematch: same room, nobody re-joins ────────────────────────────────────
  await tv.getByRole("button", { name: "جولة ثانية" }).click();
  for (const p of players) await expect(p.page.getByText("بانتظار اللاعبين")).toBeVisible();
  await tv.getByRole("button", { name: "ابدأ اللعبة" }).click();
  await detectAllRoles(players);
  expect(players.map((p) => p.role).sort()).toEqual(dealt);
  await expect(tv.getByText("السعلاة والشاعر")).toBeVisible();
  await expect(tv.getByTestId("recap")).toHaveCount(0);

  for (const p of players) await p.ctx.close();
  await hostCtx.close();
});
