# 0009. Photos are small, and kept in the database

**Status:** Accepted

A photo of an Item saves describing it. But a photo straight from a phone is 3 to 5 MB, every backup is a
whole copy, and dozens are kept: 14 on the server, then 30 and one for each month on another computer.
Fifty Items photographed that way would make each backup about 200 MB.

So the phone makes a copy of at most 100 KB before anything is kept or sent. That is about 1,000 dots
across, enough to read a label. An Item has one photo. Fifty of them add at most 5 MB to a backup.

They are kept in the database rather than as files beside it. A backup is then still one file, copied,
proved and restored just as before, and can't be missing its photos. Files would be stored once instead of
in every backup, but backing up, copying, restoring and tidying would each need a second part that could
disagree with the first. At this size that isn't worth it.

## Consequences

- Making the copy also leaves behind what the phone put in the photo, such as where it was taken.
- The original is not kept. Orbit is not a place to store photos.
- A photo never changes: a new one has a new id. So a phone fetches each once and keeps it, and shows it
  with no connection. One added with no connection waits on the phone like any other change.
  About 15 can wait at once. After that Orbit says there is no room, so nothing else recorded is lost.
- One replaced or taken away is kept for a week, so that can be undone, and then forgotten. Backups made
  before then still hold it.
- An Item that is removed, or a One-off that is done, keeps its photo in case it comes back.
- Several photos of one Item, or photos of receipts, would need this looked at again.
