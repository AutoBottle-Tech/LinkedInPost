/** Minimal environment interface required by the researcher package. */
export interface ResearcherEnv {
  NEWSAPI_KEY?: string;
  GNEWS_API_KEY?: string;
  NEWSDATA_API_KEY?: string;
  NEWSDATA_IO_KEY?: string;
  SERPAPI_API_KEY?: string;
  RESEARCHER_RSS_FEEDS?: string;
  /** Optional base-URL overrides (local fake upstreams). Unset = real provider hosts. */
  NEWSAPI_BASE_URL?: string;
  GNEWS_BASE_URL?: string;
  NEWSDATA_BASE_URL?: string;
  SERPAPI_BASE_URL?: string;
}
