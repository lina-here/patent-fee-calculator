import type { AttorneyFile, Dataset, Office, OfficeFile, Settings } from "./types";
import { takesEuropeanDates } from "./states";

type FetchFn = (url: string) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

const INDEX = "index.json"; // written by scripts/copy_data.py: sorted paths of every data file
const BUNDLE = "bundle.json"; // same script: every fee and attorney file in one; absent -> read one by one, with examples
const FEES = /^fees\/(intl\/)?[^/]+\.json$/;
const EXAMPLES = /^examples\/([^/]+)\.json$/;
const ATTORNEY = /^attorney\/[^/]+\.json$/;

// Dataset from the site's data folder `base` (e.g. "data"): index.json lists the files. Fee files keyed by their
// `office` (two for one office -> rejects), examples by file name, rates.json optional (absent -> null). Other files (facts, hosts...) not read.
// Any listed file failing to load -> rejects naming it.
export async function loadDataset(base: string, fetchFn: FetchFn = (url) => fetch(url)): Promise<Dataset> {
  const prefix = base.endsWith("/") ? base : `${base}/`;
  const get = async (path: string): Promise<unknown> => {
    const url = prefix + path;
    let response: Awaited<ReturnType<FetchFn>>;
    try {
      response = await fetchFn(url);
    } catch (error) {
      throw new Error(`could not load ${url}: ${String(error)}`);
    }
    if (!response.ok) throw new Error(`could not load ${url}: status ${response.status}`);
    return response.json();
  };

  const index = (await get(INDEX)) as string[];
  const bundle = index.includes(BUNDLE) ? ((await get(BUNDLE)) as Record<string, unknown>) : undefined;
  const read = async (path: string): Promise<unknown> => bundle?.[path] ?? get(path);
  const files: Record<string, OfficeFile> = {};
  const examples: Dataset["examples"] = {};
  const feePaths = index.filter((path) => FEES.test(path));
  const examplePaths = bundle ? [] : index.filter((path) => EXAMPLES.test(path));
  const [settings, offices, rates, feeFiles, exampleFiles, attorneyFiles, guide, searching] = await Promise.all([
    get("settings.json") as Promise<Settings>,
    get("offices.json") as Promise<Office[]>,
    index.includes("rates.json") ? (get("rates.json") as Promise<NonNullable<Dataset["rates"]>>) : Promise.resolve(null),
    Promise.all(feePaths.map((path) => read(path) as Promise<OfficeFile>)),
    Promise.all(examplePaths.map((path) => get(path) as Promise<Dataset["examples"][string]>)),
    Promise.all(index.filter((path) => ATTORNEY.test(path)).map((path) => read(path) as Promise<AttorneyFile>)),
    index.includes("reduction-guide.json") ? (get("reduction-guide.json") as Promise<Dataset["reduction_guide"]>) : Promise.resolve(undefined),
    index.includes("searching-authorities.json") ? (get("searching-authorities.json") as Promise<Dataset["searching_authorities"]>) : Promise.resolve(undefined),
  ]);
  for (const file of feeFiles) {
    if (file.office in files) throw new Error(`two fee files for office ${file.office}`);
    files[file.office] = file;
  }
  // a validation state's or the Unitary Patent's dates are EP's: a timing of its own would be silently ignored
  for (const office of offices) {
    if (takesEuropeanDates(office) && files[office.code]?.timing !== undefined) {
      const what = office.kind === "unitary" ? "unitary office" : "validation state";
      throw new Error(`${what} ${office.code}: its fee file sets its own timing`);
    }
  }
  examplePaths.forEach((path, i) => {
    examples[EXAMPLES.exec(path)![1]] = exampleFiles[i];
  });
  return { settings, offices, files, rates, examples, attorney: Object.fromEntries(attorneyFiles.map((file) => [file.office, file])), ...(guide ? { reduction_guide: guide } : {}), ...(searching ? { searching_authorities: searching } : {}) };
}
