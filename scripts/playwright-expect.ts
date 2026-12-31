type Target = {
  isVisible(): Promise<boolean>;
  textContent(): Promise<string | null>;
};

type Options = { timeout?: number };

const settle = async (check: () => Promise<boolean>, timeout = Number(process.env.TEST_EXPECT_TIMEOUT_MS ?? 120_000)) => {
  const end = Date.now() + timeout;
  while (!(await check().catch(() => false))) {
    if (Date.now() > end) throw new Error(`assertion not met within ${timeout}ms`);
    await Bun.sleep(100);
  }
};

const normalized = async (target: Target) => ((await target.textContent()) ?? "").replace(/\s+/g, " ").trim();

export const expect = (target: Target) => ({
  toBeVisible: (options?: Options) => settle(() => target.isVisible(), options?.timeout),
  not: {
    toBeVisible: (options?: Options) => settle(async () => !(await target.isVisible()), options?.timeout),
  },
  toHaveText: (text: string, options?: Options) => settle(async () => (await normalized(target)) === text, options?.timeout),
  toContainText: (text: string, options?: Options) =>
    settle(async () => (await normalized(target)).includes(text), options?.timeout),
});
