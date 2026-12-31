import type { Page } from '@playwright/test';

export interface Picture {
  /** A page in web/src/help.ts, or the one at the top. */
  id: string;
  /** What it shows, for someone who can't see it. */
  says: string;
  /** Gets there from the home screen, as someone would. */
  go: (on: Screen) => Promise<void>;
  /** Kept on the device beforehand, by the names in web/src/saved.ts. */
  kept?: Record<string, unknown>;
  /** Once Sam is here too. */
  together?: boolean;
}

/** Taps as someone would, waiting long enough not to be taken for a double tap. */
export class Screen {
  readonly page: Page;
  constructor(page: Page) {
    this.page = page;
  }
  async pause() {
    await this.page.waitForTimeout(450);
  }
  async tap(name: string | RegExp) {
    // In the panel, if one is open.
    const sheet = this.page.getByRole('dialog');
    const from = (await sheet.count()) > 0 ? sheet : this.page;
    await from.getByRole('button', { name, exact: true }).first().click();
    await this.pause();
  }
  async type(label: string, words: string) {
    await this.page.getByRole('dialog').getByLabel(label).fill(words);
  }
}

/** In the order they are taken, as those after Sam arrives look different. */
export const PICTURES: Picture[] = [
  {
    id: 'orbit',
    says: 'Orbit, with home in the middle and things circling it. The closer they are, the sooner they need someone.',
    kept: { view: 'orbit' },
    go: async () => {},
  },
  {
    id: 'colours',
    says: 'The home screen. Candles is first with a dark circle, as it is past the day to order. Bins is next, for today, in orange.',
    go: async () => {},
  },
  {
    id: 'fit',
    says: 'The home screen in Compact. Everything is a line, and those that need someone have a button such as Ordered or Done.',
    kept: { compact: true },
    go: async () => {},
  },
  {
    id: 'low',
    says: 'The panel that Running low opens, with the things already here to choose from.',
    go: (on) => on.tap('Running low'),
  },
  {
    id: 'add',
    says: 'Matches has just been added, and Orbit asks what it is: something to buy, to do now and then, to do once, or done on set days.',
    go: async (on) => {
      await on.tap('Add');
      await on.type('Something to keep track of', 'Matches');
      await on.tap('Add');
    },
  },
  {
    id: 'repeats',
    says: 'All about Bins, with when it comes round open: general waste every week, and recycling and garden waste every two.',
    go: async (on) => {
      await on.tap('Edit: Bins');
      await on.tap('When it comes round');
    },
  },
  {
    id: 'link',
    says: 'All about Cat treatment, with what it uses open: one tablet for Miso and half a tablet for Tofu.',
    go: async (on) => {
      await on.tap(/^Everything/);
      await on.tap(/^Cat treatment/);
      await on.tap('What it uses');
    },
  },
  {
    id: 'change',
    says: 'What has happened to Cat litter: when it was ordered, when it arrived, where it was from and what it cost.',
    go: async (on) => {
      await on.tap('Edit: Cat litter');
      await on.tap('What has happened');
    },
  },
  {
    id: 'find',
    says: 'Everything, with a box to search in, a button for each type of thing, and one for each Topic.',
    go: (on) => on.tap(/^Everything/),
  },
  {
    id: 'looking-back',
    says: 'Looking back over 12 months. Each thing has a mark for every time it was got, as high as what it cost, and says how often that was and whether the cost went up.',
    go: async (on) => {
      await on.tap(/^Everything/);
      await on.tap('Looking back');
    },
  },
  {
    id: 'reminders',
    says: 'All about Bins, with its reminders open: at 7pm the day before.',
    go: async (on) => {
      await on.tap('Edit: Bins');
      await on.tap('Reminders');
    },
  },
  {
    id: 'share',
    together: true,
    says: 'All about Cat litter, asking who does it: Anyone, You or Sam.',
    go: async (on) => {
      await on.tap('Edit: Cat litter');
      await on.tap('Who does it');
      await on.tap(/^Who does it Add/);
    },
  },
  {
    id: 'just-me',
    together: true,
    says: 'The panel that Add opens, with Just me chosen.',
    go: async (on) => {
      await on.tap('Add');
      await on.type('Something to keep track of', 'Birthday present');
      await on.tap('Just me');
    },
  },
  {
    id: 'invite',
    together: true,
    says: 'Inviting Kim, with what they see and what they can do to choose from.',
    go: async (on) => {
      await on.tap('Alex');
      await on.tap('People in Sample House');
      await on.tap('Invite someone');
      await on.type('What are they called?', 'Kim');
    },
  },
];
