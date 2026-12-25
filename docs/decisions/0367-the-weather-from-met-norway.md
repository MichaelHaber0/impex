# ADR-0367: The public number's weather comes from MET Norway, its towns from a list of its own

Status: accepted (2026-12-23). Builds on ADR-0170 and ADR-0366. Issue E-1459.

## Context
"Is it gonna snow tomorrow" in Denver took 28 seconds of searching and ended in "I couldn't get the actual weather numbers": weather sites
fill their pages in a browser or refuse programs. It is one of the first things a new person asks.

## Decision
1. **The forecast is MET Norway's** (`api.met.no`, Locationforecast 2.0): the whole world, no key, no price, any use allowed when it is
   credited (CC BY 4.0) and told who asks. `src/public/weather.ts` keeps an answer until the service's own `Expires`, asks with two decimals
   and never twice for the same town before that, as its terms want. The owner's agent keeps its own weather tool.
2. **The town is looked up here** (`src/shared/places.ts`): 64,743 towns from GeoNames (CC BY 4.0) in one packed file of 1 MB, about 4 MB in
   memory once it is used. "LA", "philly", "austin texas", "São Paulo" and "London, UK" are found; the largest town wins unless a state or
   country is named. Only coordinates leave, never the words of the person.
3. **The answer is numbers in IMPEX's own words**, in the units people there read, by the town's own days. It does not mark the turn as
   third-party text, so the same message may still set a reminder, and a daily job can use it.
4. **The service is told the public address of the site** in the User-Agent, because its terms ask for a way to reach whoever calls. No name, no
   email address, nothing about the person who asks.

## Rejected
- **Open-Meteo**: its free access is for non-commercial use, counts 10,000 calls a day for an address, and was used up at the time for the shared
  address of the test machine. Its place search finds nothing for "Washington DC", "austin texas" and "London, UK", and takes "LA" for Cambodia.
- **Nominatim** for the place: one request a second for all users together, no repeating use, no confidential words.
- **National Weather Service**: only the United States.
- **Reading a weather page**: fails as above, and marks the turn as third-party text.

## Limits
No percentage for rain (the service gives amounts) and the tool says so. No storm warnings. Nine days. A state or a region alone ("Georgia") is no town: the
person is asked. The list is of 2026-12-23; `scripts/build-places.ts` makes a new one.
