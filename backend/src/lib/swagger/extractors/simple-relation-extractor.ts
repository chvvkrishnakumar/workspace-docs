/**
 * Simple relation extractor that provides fallback relation mappings
 * This is used when Drizzle relation extraction fails
 */

export function getSimpleRelationMap(_entityName: string): Record<string, string> {
  // Return empty map - all relations should come from DB schemas
  // This function exists for backward compatibility
  return {};
}
