package org.example.aispingboot.event;

import java.util.List;

/** Clears active work and in-memory summaries together with persisted conversation erasure. */
public record UserSessionsErased(long userId, List<Long> sessionIds) { }
