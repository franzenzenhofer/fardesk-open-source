// Where the Coordinator files a bug report (feature "bug-reports", #219): `coordinator.bugReports.repository` in
// config.json, as "owner/name" on GitHub. The default is the public Fardesk repository, which the public README, the
// security policy and the app's settings already name; null means none: the tool then gives the text to copy.
import { z } from "zod";

/** The public repository's address, as the public documents write it. */
export const PUBLIC_REPOSITORY_URL = "https://github.com/franzenzenhofer/fardesk-open-source";
const GITHUB = "https://github.com/";
/** "owner/name" of the public repository. */
export const PUBLIC_REPOSITORY = PUBLIC_REPOSITORY_URL.slice(GITHUB.length);

/** A GitHub repository as the command line names it: owner, a slash, the repository. */
export const repositorySchema = z.string().regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\/[A-Za-z0-9._-]+$/u, "a repository is owner/name, for example example-owner/example-repo");
