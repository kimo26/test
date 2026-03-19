import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import type { BrowserConfig } from "../types/index.js";
import { logger } from "../utils/logger.js";
import { humanDelay } from "../utils/rate-limiter.js";
import fs from "fs";

/**
 * LinkedInBrowser wraps Playwright to provide safe, rate-limited
 * LinkedIn interactions with human-like behavior patterns.
 */
export class LinkedInBrowser {
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private page: Page | null = null;
  private config: BrowserConfig;

  constructor(config: BrowserConfig) {
    this.config = config;
  }

  async launch(): Promise<void> {
    fs.mkdirSync(this.config.userDataDir, { recursive: true });

    this.browser = await chromium.launch({
      headless: this.config.headless,
      slowMo: this.config.slowMo,
    });

    this.context = await this.browser.newContext({
      userAgent:
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
      viewport: { width: 1440, height: 900 },
      locale: "en-US",
      timezoneId: "America/New_York",
    });

    // Inject session cookie if provided
    if (this.config.sessionCookie) {
      await this.context.addCookies([
        {
          name: "li_at",
          value: this.config.sessionCookie,
          domain: ".linkedin.com",
          path: "/",
          httpOnly: true,
          secure: true,
          sameSite: "None",
        },
      ]);
      logger.info("LinkedIn session cookie injected");
    }

    this.page = await this.context.newPage();

    // Block unnecessary resources to speed up and reduce fingerprint
    await this.page.route("**/*", (route) => {
      const type = route.request().resourceType();
      if (["image", "font", "media"].includes(type)) {
        route.abort();
      } else {
        route.continue();
      }
    });

    logger.info("Browser launched");
  }

  async close(): Promise<void> {
    await this.context?.close();
    await this.browser?.close();
    this.page = null;
    this.context = null;
    this.browser = null;
    logger.info("Browser closed");
  }

  private getPage(): Page {
    if (!this.page) throw new Error("Browser not launched. Call launch() first.");
    return this.page;
  }

  /**
   * Verify we're logged in to LinkedIn.
   */
  async verifyLogin(): Promise<boolean> {
    const page = this.getPage();
    await page.goto("https://www.linkedin.com/feed/", {
      waitUntil: "domcontentloaded",
    });
    await humanDelay(2000);

    const url = page.url();
    const loggedIn =
      !url.includes("/login") && !url.includes("/authwall");

    if (!loggedIn) {
      logger.warn(
        "Not logged in to LinkedIn. Please provide a valid session cookie or login manually."
      );
    } else {
      logger.info("LinkedIn login verified");
    }
    return loggedIn;
  }

  // ─── Search ───────────────────────────────────────────────────

  /**
   * Search LinkedIn People with the given query and filters.
   * Returns an array of raw profile cards parsed from search results.
   */
  async searchPeople(
    query: string,
    options: {
      page?: number;
      industries?: string[];
      locations?: string[];
      titles?: string[];
    } = {}
  ): Promise<LinkedInSearchResult[]> {
    const pg = this.getPage();
    const pageNum = options.page ?? 1;

    // Build search URL
    const searchParams = new URLSearchParams({
      keywords: query,
      origin: "GLOBAL_SEARCH_HEADER",
    });
    if (pageNum > 1) {
      searchParams.set("page", String(pageNum));
    }

    const url = `https://www.linkedin.com/search/results/people/?${searchParams.toString()}`;
    logger.info(`Searching LinkedIn: ${url}`);

    await pg.goto(url, { waitUntil: "domcontentloaded" });
    await humanDelay(3000, 40);

    // Scroll to load all results
    await this.scrollToBottom();

    // Parse search results
    const results = await pg.evaluate(() => {
      const cards = document.querySelectorAll(
        ".reusable-search__result-container"
      );
      return Array.from(cards).map((card) => {
        const nameEl = card.querySelector(
          ".entity-result__title-text a span[aria-hidden='true']"
        );
        const linkEl = card.querySelector(
          ".entity-result__title-text a"
        ) as HTMLAnchorElement | null;
        const headlineEl = card.querySelector(
          ".entity-result__primary-subtitle"
        );
        const locationEl = card.querySelector(
          ".entity-result__secondary-subtitle"
        );
        const connectionEl = card.querySelector(
          ".entity-result__badge-text"
        );
        const imgEl = card.querySelector(
          ".presence-entity__image"
        ) as HTMLImageElement | null;

        return {
          fullName: nameEl?.textContent?.trim() ?? "",
          linkedinUrl: linkEl?.href?.split("?")[0] ?? "",
          headline: headlineEl?.textContent?.trim() ?? "",
          location: locationEl?.textContent?.trim() ?? "",
          connectionDegree: connectionEl?.textContent?.trim() ?? "",
          profileImageUrl: imgEl?.src ?? null,
        };
      });
    });

    logger.info(`Found ${results.length} search results on page ${pageNum}`);
    return results.filter((r) => r.fullName && r.linkedinUrl);
  }

  // ─── Profile Scraping ────────────────────────────────────────

  /**
   * Visit a LinkedIn profile and extract detailed information.
   */
  async scrapeProfile(profileUrl: string): Promise<LinkedInProfile> {
    const pg = this.getPage();
    logger.info(`Scraping profile: ${profileUrl}`);

    await pg.goto(profileUrl, { waitUntil: "domcontentloaded" });
    await humanDelay(2500, 30);
    await this.scrollToBottom();

    const profile = await pg.evaluate(() => {
      const nameEl = document.querySelector(".text-heading-xlarge");
      const headlineEl = document.querySelector(".text-body-medium.break-words");
      const locationEl = document.querySelector(
        ".text-body-small.inline.t-black--light.break-words"
      );
      const aboutEl = document.querySelector(
        "#about ~ div .inline-show-more-text"
      );
      const connectionCountEl = document.querySelector(
        "span.t-bold:not(.text-heading-xlarge)"
      );

      // Extract experience
      const experienceSection = document.querySelector("#experience");
      const experienceItems = experienceSection
        ? Array.from(
            experienceSection.parentElement?.querySelectorAll(
              ".artdeco-list__item"
            ) ?? []
          ).map((item) => {
            const titleEl = item.querySelector(
              ".t-bold span[aria-hidden='true']"
            );
            const companyEl = item.querySelector(
              ".t-normal span[aria-hidden='true']"
            );
            const dateEl = item.querySelector(
              ".t-black--light span[aria-hidden='true']"
            );
            return {
              title: titleEl?.textContent?.trim() ?? "",
              company: companyEl?.textContent?.trim() ?? "",
              dates: dateEl?.textContent?.trim() ?? "",
            };
          })
        : [];

      // Extract recent activity/posts
      const activityItems = Array.from(
        document.querySelectorAll(
          ".feed-shared-update-v2__description"
        )
      )
        .slice(0, 5)
        .map((el) => el.textContent?.trim() ?? "");

      return {
        fullName: nameEl?.textContent?.trim() ?? "",
        headline: headlineEl?.textContent?.trim() ?? "",
        location: locationEl?.textContent?.trim() ?? "",
        about: aboutEl?.textContent?.trim() ?? "",
        connectionCount: connectionCountEl?.textContent?.trim() ?? "",
        experience: experienceItems,
        recentActivity: activityItems,
      };
    });

    logger.info(`Scraped profile: ${profile.fullName}`);
    return profile;
  }

  // ─── Recent Activity ──────────────────────────────────────────

  /**
   * Scrape a prospect's recent LinkedIn activity (posts, comments).
   */
  async scrapeActivity(profileUrl: string): Promise<LinkedInActivityItem[]> {
    const pg = this.getPage();
    const activityUrl = `${profileUrl.replace(/\/$/, "")}/recent-activity/all/`;

    logger.info(`Scraping activity: ${activityUrl}`);
    await pg.goto(activityUrl, { waitUntil: "domcontentloaded" });
    await humanDelay(2500, 30);
    await this.scrollToBottom();

    const activities = await pg.evaluate(() => {
      const posts = document.querySelectorAll(".feed-shared-update-v2");
      return Array.from(posts)
        .slice(0, 10)
        .map((post) => {
          const textEl = post.querySelector(
            ".feed-shared-update-v2__description"
          );
          const typeEl = post.querySelector(".feed-shared-header__text");
          const dateEl = post.querySelector(
            ".feed-shared-actor__sub-description"
          );
          const socialCounts = post.querySelector(
            ".social-details-social-counts"
          );

          return {
            type: typeEl?.textContent?.includes("shared")
              ? "share"
              : typeEl?.textContent?.includes("commented")
                ? "comment"
                : "post",
            content: textEl?.textContent?.trim() ?? "",
            date: dateEl?.textContent?.trim() ?? null,
            engagement: socialCounts?.textContent?.trim() ?? null,
          };
        });
    });

    logger.info(`Found ${activities.length} activity items`);
    return activities;
  }

  // ─── Connection Request ───────────────────────────────────────

  /**
   * Send a connection request to a LinkedIn profile.
   * @param profileUrl The LinkedIn profile URL
   * @param note Optional note (max 300 chars)
   * @returns true if connection sent successfully
   */
  async sendConnectionRequest(
    profileUrl: string,
    note?: string
  ): Promise<boolean> {
    const pg = this.getPage();
    logger.info(`Sending connection request to: ${profileUrl}`);

    await pg.goto(profileUrl, { waitUntil: "domcontentloaded" });
    await humanDelay(2000, 30);

    // Click the Connect button
    const connectBtn = await pg.$(
      'button[aria-label*="Connect"], button[aria-label*="connect"]'
    );

    if (!connectBtn) {
      // Try the "More" dropdown
      const moreBtn = await pg.$('button[aria-label="More actions"]');
      if (moreBtn) {
        await moreBtn.click();
        await humanDelay(1000);
        const connectOption = await pg.$(
          'div[data-control-name="connect"]'
        );
        if (connectOption) {
          await connectOption.click();
        } else {
          logger.warn(
            `No connect option found for ${profileUrl} — may already be connected or pending`
          );
          return false;
        }
      } else {
        logger.warn(`No connect button found for ${profileUrl}`);
        return false;
      }
    } else {
      await connectBtn.click();
    }

    await humanDelay(1500);

    // Add a note if provided
    if (note) {
      const addNoteBtn = await pg.$('button[aria-label="Add a note"]');
      if (addNoteBtn) {
        await addNoteBtn.click();
        await humanDelay(800);

        const noteTextarea = await pg.$("#custom-message");
        if (noteTextarea) {
          await noteTextarea.fill(note.slice(0, 300));
          await humanDelay(500);
        }
      }
    }

    // Click Send
    const sendBtn = await pg.$(
      'button[aria-label="Send invitation"], button[aria-label="Send now"]'
    );
    if (sendBtn) {
      await sendBtn.click();
      await humanDelay(1500);
      logger.info(`Connection request sent to ${profileUrl}`);
      return true;
    }

    logger.warn(`Could not complete connection request for ${profileUrl}`);
    return false;
  }

  // ─── Send Message ─────────────────────────────────────────────

  /**
   * Send a direct message to a 1st-degree connection.
   */
  async sendMessage(profileUrl: string, message: string): Promise<boolean> {
    const pg = this.getPage();
    logger.info(`Sending message to: ${profileUrl}`);

    await pg.goto(profileUrl, { waitUntil: "domcontentloaded" });
    await humanDelay(2000, 30);

    // Click the Message button
    const msgBtn = await pg.$(
      'button[aria-label*="Message"], a[data-control-name="message"]'
    );
    if (!msgBtn) {
      logger.warn(
        `No message button found for ${profileUrl} — may not be a 1st-degree connection`
      );
      return false;
    }

    await msgBtn.click();
    await humanDelay(2000);

    // Type the message in the compose box
    const composeBox = await pg.$(
      'div[role="textbox"][contenteditable="true"]'
    );
    if (!composeBox) {
      logger.warn("Could not find message compose box");
      return false;
    }

    // Type like a human — chunk by chunk
    await this.humanType(composeBox, message);
    await humanDelay(1000);

    // Click send
    const sendBtn = await pg.$(
      'button[type="submit"].msg-form__send-button, button.msg-form__send-button'
    );
    if (sendBtn) {
      await sendBtn.click();
      await humanDelay(1500);
      logger.info(`Message sent to ${profileUrl}`);
      return true;
    }

    logger.warn(`Could not send message to ${profileUrl}`);
    return false;
  }

  // ─── Check for New Connections ────────────────────────────────

  /**
   * Check the "My Network" page for recently accepted connections.
   * Returns profile URLs of new connections.
   */
  async checkNewConnections(): Promise<string[]> {
    const pg = this.getPage();
    await pg.goto(
      "https://www.linkedin.com/mynetwork/invite-connect/connections/",
      { waitUntil: "domcontentloaded" }
    );
    await humanDelay(2500);

    const urls = await pg.evaluate(() => {
      const links = document.querySelectorAll(
        ".mn-connection-card__link"
      );
      return Array.from(links)
        .slice(0, 20)
        .map((a) => (a as HTMLAnchorElement).href.split("?")[0]);
    });

    logger.info(`Found ${urls.length} recent connections`);
    return urls;
  }

  // ─── Helpers ──────────────────────────────────────────────────

  private async scrollToBottom(): Promise<void> {
    const pg = this.getPage();
    let previousHeight = 0;
    let scrollAttempts = 0;
    const maxScrolls = 5;

    while (scrollAttempts < maxScrolls) {
      const currentHeight = await pg.evaluate(() => document.body.scrollHeight);
      if (currentHeight === previousHeight) break;

      previousHeight = currentHeight;
      await pg.evaluate(() =>
        window.scrollTo({ top: document.body.scrollHeight, behavior: "smooth" })
      );
      await humanDelay(1500, 20);
      scrollAttempts++;
    }
  }

  private async humanType(
    element: ReturnType<Page["$"]> extends Promise<infer T> ? NonNullable<T> : never,
    text: string
  ): Promise<void> {
    // Type in chunks of 5-15 characters with small delays
    let i = 0;
    while (i < text.length) {
      const chunkSize = Math.min(
        Math.floor(Math.random() * 10) + 5,
        text.length - i
      );
      const chunk = text.slice(i, i + chunkSize);
      await element.type(chunk, { delay: Math.random() * 50 + 30 });
      i += chunkSize;
      if (Math.random() < 0.3) {
        await humanDelay(300, 50);
      }
    }
  }
}

// ─── Types for browser results ─────────────────────────────────

export interface LinkedInSearchResult {
  fullName: string;
  linkedinUrl: string;
  headline: string;
  location: string;
  connectionDegree: string;
  profileImageUrl: string | null;
}

export interface LinkedInProfile {
  fullName: string;
  headline: string;
  location: string;
  about: string;
  connectionCount: string;
  experience: { title: string; company: string; dates: string }[];
  recentActivity: string[];
}

export interface LinkedInActivityItem {
  type: string;
  content: string;
  date: string | null;
  engagement: string | null;
}
