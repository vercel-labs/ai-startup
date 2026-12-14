import { disableRoute } from "eve/channels";

// The Next.js app owns the homepage; do not expose the EVE inspection UI.
export default disableRoute();
