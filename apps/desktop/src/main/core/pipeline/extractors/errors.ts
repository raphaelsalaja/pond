export class ExtractorError extends Error {
  constructor(message?: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class UnsupportedError extends ExtractorError {}

export class AuthRequiredError extends ExtractorError {
  constructor(
    message?: string,
    public source?: string,
  ) {
    super(message);
  }
}

export class RateLimitedError extends ExtractorError {
  constructor(
    public retryAfterSec?: number,
    message?: string,
  ) {
    super(message ?? "rate limited");
  }
}

/** Pond held the request back or already parked the Source, so settling the task must not add another cooldown. */
export class SourceBusyError extends RateLimitedError {}

export class GeoRestrictedError extends ExtractorError {
  constructor(
    public countries?: Array<string>,
    message?: string,
  ) {
    super(message ?? "geo restricted");
  }
}

export class TransientError extends ExtractorError {}

/**
 * Retrying is worthwhile, but the failure belongs to this Save and says
 * nothing about its Source's health, so it must not count toward the
 * source circuit breaker.
 */
export class SaveTransientError extends TransientError {}

/** The capture did what it could; only a secondary field is still missing. */
export class CaptureIncompleteError extends SaveTransientError {}

/** The page loaded and answered, but Pond found nothing on it that it could read. */
export class EmptyHarvestError extends SaveTransientError {}

/** The Source answered with a bot check. The harvest already paused the Source, so this must not also count toward its circuit breaker. */
export class ChallengedError extends TransientError {}

export class TerminalError extends ExtractorError {}
