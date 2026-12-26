# Put VayuPath online for free

Checked on 26 December 2026. Free plans change, so look at the linked pages again before you rely on them.

## Which host

| Host | Free server that runs our Docker image | Why, or why not |
| --- | --- | --- |
| **[Render](https://render.com/docs/free)** | Yes, 512 MB and a tenth of a processor | **Chosen.** [No card needed](https://render.com/articles/platforms-with-a-real-free-tier-for-developers-in-2026), has a Singapore region, wakes up by itself |
| [Hugging Face Spaces](https://huggingface.co/docs/hub/spaces-overview) | No | Docker needs the PRO plan, 9 dollars a month |
| [Koyeb](https://www.koyeb.com/docs/reference/instances) | Unclear | The docs describe a free server, the [price page](https://www.koyeb.com/pricing) does not list it. Only Frankfurt or Washington |
| [Google Cloud Run](https://cloud.google.com/run/pricing) | A monthly allowance | Every open map keeps the server busy, so the allowance would go quickly, and then it costs money |

## What to expect from the free plan

- **It sleeps** after 15 minutes without visitors. The next visitor waits about a minute, then it works by itself.
- **5 GB of traffic a month.** The live stream is about 5 MB an hour for each viewer (measured with 300 simulated aircraft), and a first visit about 2 MB. Without a card on file, Render stops the site until the next month when the 5 GB are used, and does not charge you.
- **About 50 minutes of live data a day**, from adsb.lol's 500 requests. After that the site plays the labelled recording.
- **The disk is wiped** on each sleep, so replay and the last day of flight paths stay short.

## Steps

1. Merge `render.yaml` into `main`, with all four GitHub checks green.
2. Make an account at [render.com](https://dashboard.render.com/register), with GitHub. Do not add a card.
3. Choose **New**, then **Blueprint**, and pick the `vayupath` repository. Give Render access to this repository only.
4. Check that the plan says **Free**, then apply. The first build takes some minutes.
5. Open the address Render shows, and `/api/health` behind it. It should say `"mode":"live"` and `"source":"adsb.lol"`.
6. On GitHub, open the repository's **Settings**, **Secrets and variables**, **Actions**, **Variables**, and add `SITE_URL` with that address, without a slash at the end. GitHub then looks at the site twice an hour and emails you when it is down.

If `/api/health` says that adsb.lol refuses or cannot be reached, its servers may not answer Render's address. We can only find that out there. The site then still plays the recording.

Optional keys go into Render's **Environment** page, never into the code: `VAYU_ARCGIS_KEY` and `VAYU_LLM_KEY`.
