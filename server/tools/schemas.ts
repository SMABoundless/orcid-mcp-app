// Argument shapes the tools share.
import { z } from "zod";
import { MAX_ROWS } from "../constants.js";

export const OrcidIdSchema = z.string().trim().min(15).max(100)
  .describe('The ORCID iD, e.g. "0000-0002-1825-0097". An orcid.org address works too.');

export const CountSchema = (what: string, fallback: number) =>
  z.number().int().min(1).max(MAX_ROWS).default(fallback).describe(`${what} per page (1-${MAX_ROWS}, default ${fallback})`);

// Coerced, because years are often given as strings such as "2020"
export const YearSchema = z.coerce.number().int().min(1000).max(2100);

/** ORCID's numbers for the entries on a record. Accepted as numbers or strings; kept as strings. */
export const PutCodeSchema = z.union([z.string().trim().regex(/^\d{1,15}$/), z.number().int().positive()]).transform(v => String(v));
