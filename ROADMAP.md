# Cinema Night roadmap

Ideas for future versions. Nothing here is built yet.

## Movie night events (with friends or family)
**The idea:** create an event, which opens a shared space. Add members, each member suggests movies, and everyone votes.

First version:
- Create an event with a name, date and time
- Invite members with a link
- Each member suggests movies from search or their own list
- Vote on suggestions and see the tally live
- Host closes voting and the winner is picked
- Mark the winner as watched afterwards

To decide:
- How many suggestions and votes per member?
- Tie-break: host chooses, or random draw?
- Join with a link and a nickname, or with an account?

Proposed extras (not requested):
- Hide movies that members have already watched
- Show where the winner streams
- Each member rates it after the night

**What it needs:** an online database so phones can share an event. Today all data stays on one phone. Options: Firebase, Supabase, or a small server with PostgreSQL on Railway. Members also need movie data without each having a key, so the key would move to a server.

## Next features, in this order
- Sort the list by score, length or date added
- Year in movies: how many you watched, top genres and favourites

## Data safety and sync
- Sign in and sync to an online database, so data survives a lost or reset phone. Movie night events need the same database.
- Automatic backup until then

## Movie nights: first version built in 0.16.0
- Join: invite link and a name, no password
- Suggestions: up to 2 per member per night
- Voting: yes to any you would watch; most votes wins, host breaks ties
- Details: date, time, place, coming / not coming
- After: winner is added to each member's list; ratings stay private
- Host settings: suggestions per member (default 2) and votes per member (default: no limit)
- Small chat room for each night
- "Who brings what" list: host adds items, members tap to take one and can add more

## Security (later)
- Stronger login for the admin page: for example Cloudflare Access with an emailed one-time code in front of /admin, and a lock after repeated wrong passwords

## Sharing
- Small server (for example Cloudflare Workers, free tier): short links, WhatsApp link preview, full data for friends without a key. The TMDB key is stored on the server, with limits on use.
- Share inside the app with friends who have it: sign-in, friends list, permission to share, careful handling of contacts

## Also discussed
- Android APK, built manually only
  - Milestone: real reminder notifications from the app (until then, reminders go through Google Calendar)
- AI: natural-language search and reading your notes for better suggestions
- Use the Visuals, Music, Pacing and Ending tags in suggestions
- Hebrew titles and right-to-left layout
