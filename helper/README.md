# Bible helper

A small private server for The Books of the Bible. It keeps the owner's keys so the people they invite never need any, and sends the daily reminders. It runs on Cloudflare's free plan.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/mrdduder/Bible-Reading-Tracker/tree/main/helper)

After it is deployed, copy its address (it ends in `workers.dev`) into the app: Settings, Share this app. The first app to connect becomes the owner, so do that right away. No keys are typed here or kept in this repository.

Locked out (new phone)? In Cloudflare, add a variable named `RESET` to this Worker with any long word, then connect again from the app and enter that word when asked. Remove the variable afterwards.

The live helper is rebuilt by Cloudflare from this folder whenever `main` changes, so an update here reaches it in a minute or two. The database number in `wrangler.jsonc` is only a name for the database, not a key.
