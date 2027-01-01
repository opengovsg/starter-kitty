/**
 * The part of the {@link https://standardschema.dev | Standard Schema}
 * interface this package uses to validate cached values.
 *
 * Zod, Valibot, ArkType and other validation libraries implement it, so their
 * schemas can be passed as an entity's `value` without an adapter.
 *
 * @public
 */
export interface StandardSchemaV1<Output = unknown> {
  readonly '~standard': {
    readonly version: 1
    readonly vendor: string
    readonly validate: (value: unknown) => StandardSchemaV1Result<Output> | Promise<StandardSchemaV1Result<Output>>
    readonly types?: { readonly input: unknown; readonly output: Output } | undefined
  }
}

/**
 * The outcome of validating a value against a {@link StandardSchemaV1}.
 *
 * @public
 */
export type StandardSchemaV1Result<Output> =
  | { readonly value: Output; readonly issues?: undefined }
  | { readonly issues: ReadonlyArray<{ readonly message: string }> }
