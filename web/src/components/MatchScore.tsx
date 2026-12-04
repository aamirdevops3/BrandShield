import { useMatchScore } from "../lib/matchScore";

/** Renders the app-wide similarity rule, for example "100%". Use inside JSX text. */
export function MatchScore() {
  return <>{useMatchScore()}%</>;
}
