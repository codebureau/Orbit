# 0010. People are given abilities, not roles

**Status:** Accepted

ADR-0002 left invitations, permissions, private Items and assigning to be decided. Households differ: a
family, housemates, someone helping from elsewhere. So Orbit has no roles such as adult, child or admin.
Each Person in a Household has three separate settings, named for what they allow:

- **Sees:** everything, or only what is shared with them.
- **Does:** can use (say something is Running low, Ordered, Arrived or done), or can also change (add,
  edit, remove, share and assign).
- **People:** can invite and remove people, and change these settings. Whoever set Orbit up starts with it,
  and a Household always has someone who does.

None of them shows what someone else has marked **Just me**, including the third.

## Private from people, not from the server

Whoever runs the server can read its database and backups, and can make a code that signs in as anyone.
Orbit can't prevent that, and says so where **Just me** is chosen. Running the server is not a setting in
Orbit and gives no extra powers in the app.

## Considered options

- **Named roles, or an admin.** Quick to pick, but they assume how a household works, and an admin suggests
  someone who may see everything.
- **Encrypting private things so the server can't read them.** The server has to read a thing to remind
  someone about it, and losing a phone could lose the thing for good.
- **Public sign-in, on web hosting or through a tunnel.** Nobody would need the VPN, but the sign-in page
  would face the internet. Asking a few people to install the VPN is easier. Invitations don't depend on it,
  so this can change.

## Consequences

- The server applies these rules to everything it sends or accepts. Hiding something only on the phone is
  not enough, because the phone keeps a copy of what it was sent.
- What someone can't see must not be hinted at: not in counts, history, Topics, Suppliers offered, or a
  message that a name or Barcode is already used. So two things nobody can see both of may share a name.
- What someone added themselves is always in their sight, as is what they are asked to do. Something they are
  asked to do just this once stays in sight for a week after, so that it can be corrected.
- Whoever can invite people sees everything that isn't Just me. They could show themselves the rest anyway,
  and it would only be a hint that there is more.
- A Topic, or a thing, is shared by someone who sees everything, as only they know what is in it or who else
  sees it.
- Reminders are worked out for each Person from what they can see and what is assigned. This replaces the
  last consequence of ADR-0007 for a Routine that is assigned: only that Person is reminded at its own time.
- One new notification: a Routine that is assigned and still not done can tell everyone who can see it, once,
  at a time someone chose for that. It is off unless chosen, so notifications stay rationed. ADR-0011
  adds two more.
- Offering Orbit beyond one household's own server would need a larger change, and isn't designed for here.
