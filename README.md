# GOTM score entry

Score-entry site for the club's Game of the Month leaderboards. It reads and writes a game repo's `data/results.json` through the GitHub API and loads that repo's `gotm.js` for the month's rules.

A new month: create the game's repo with `index.html`, `gotm.js` and `data/results.json`, then change the repo in ⚙️ Setup. The GitHub token is stored only in the browser where it was entered.
