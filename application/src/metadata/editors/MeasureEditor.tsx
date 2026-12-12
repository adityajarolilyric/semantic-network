import { useDraftTracker } from '../../workspace/useDraftTracker'
import { ChoicePicker } from '../../workspace/ChoicePicker'
import { TemporalSettings } from './TemporalSettings'
import { ConversionSettings } from './ConversionSettings'
import { useGrainCatalog } from '../useGrainCatalog'
import { resolveMeasureGrain } from '../grainCatalog'
import { CompatibilityGraphPanel } from '../CompatibilityGraphPanel'
import {
  FormulaBuilder,
  type FormulaFunction,
  type FormulaMeasureAvailability,
} from '../FormulaBuilder'
import { metadataApi } from '../api'
import { MeasureBaseVisibility } from './MeasureBaseVisibility'
import { FieldHelp } from '../../components/FieldHelp'
import { useEffect, useId, useState } from 'react'
import { formatFormula, formulaUnit, namedFormula } from '../formula'
import {
  typedResultType,
  numericType,
  aggregationOptions,
  aggregationForType,
} from '../measureTypes'
import { useFormulaValidation, validateFormula, type FormulaRequest } from '../useFormulaValidation'
import type { FormulaAttribute } from '../formula'
import type { Aggregation, CalcDefinition, Measure, RefDefinition, SourceColumn } from '../types'
import { Actions, Check, IdentityFields, options, Select, Text, type EditorProps } from './Fields'
export const defaultAggregation: Aggregation = {
  nonTime: 'sum',
  time: 'sum',
  nullInputPolicy: 'ignore',
  allNullResult: 'null',
}
export function MeasureEditor({
  initial: suppliedInitial,
  data,
  editing,
  onSave,
  onCancel,
  busy,
  guided = false,
  onDirty,
  base,
  baseLevelId,
  quick = false,
}: EditorProps<Measure> & { base?: string; baseLevelId?: string | null; quick?: boolean }) {
  const initial = resolveMeasureGrain(suppliedInitial, data)
  const [advanced, setAdvanced] = useState(false)
  const [showCompatibility, setShowCompatibility] = useState(false)
  const showSettings = !quick || advanced
  const dimensionMembers = useGrainCatalog(data, base)
  const Picker = guided ? ChoicePicker : Select
  const [value, set] = useState(initial)
  const [text, setText] = useState(
    editing && initial.definition.measureType === 'calculated'
      ? namedFormula(
          initial.name,
          formatFormula(
            initial.definition.formula.expression,
            data.measures,
            dimensionMembers.levels.find((l) => l.objectId === initial.definition.nativeGrainId)
              ?.definition.grain.columns,
            undefined,
            dimensionMembers.levels.find((l) => l.objectId === initial.definition.nativeGrainId),
          ),
        )
      : '',
  )
  const [error, setError] = useState('')
  useDraftTracker({ value, text }, suppliedInitial, onDirty)
  const [validatingSave, setValidatingSave] = useState(false)
  const d = value.definition
  const [attributes, setAttributes] = useState<FormulaAttribute[]>([])
  const [attributeError, setAttributeError] = useState('')
  const [functions, setFunctions] = useState<FormulaFunction[]>([])
  const [functionError, setFunctionError] = useState('')
  const [measureAvailability, setMeasureAvailability] = useState<FormulaMeasureAvailability>({})
  const [measureError, setMeasureError] = useState('')
  useEffect(() => {
    setMeasureAvailability({})
    setMeasureError('')
    if (!base || d.measureType !== 'calculated' || !d.nativeGrainId) return
    const controller = new AbortController()
    const query = new URLSearchParams({ nativeGrainId: d.nativeGrainId, objectId: value.objectId })
    void metadataApi
      .request<{ measureId: string; available: boolean; reason: string }[]>(
        base + '/measures/formula/measures?' + query,
        'GET',
        undefined,
        undefined,
        controller.signal,
      )
      .then((items) => {
        if (!controller.signal.aborted)
          setMeasureAvailability(Object.fromEntries(items.map((item) => [item.measureId, item])))
      })
      .catch((error) => {
        if (!controller.signal.aborted) setMeasureError(error.message)
      })
    return () => controller.abort()
  }, [base, d.measureType, d.nativeGrainId, value.objectId, data.measures])
  useEffect(() => {
    setFunctions([])
    setFunctionError('')
    if (!base) return
    const controller = new AbortController()
    void metadataApi
      .request<{ functions: FormulaFunction[] }>(
        base + '/measures/formula/language',
        'GET',
        undefined,
        undefined,
        controller.signal,
      )
      .then((result) => {
        if (!controller.signal.aborted) setFunctions(result.functions)
      })
      .catch((error) => {
        if (!controller.signal.aborted) setFunctionError(error.message)
      })
    return () => controller.abort()
  }, [base])
  useEffect(() => {
    setAttributes([])
    setAttributeError('')
    if (!base || d.measureType !== 'calculated' || !d.nativeGrainId) return
    const controller = new AbortController()
    void metadataApi
      .request<FormulaAttribute[]>(
        base + '/measures/formula/attributes?dimensionId=' + encodeURIComponent(d.nativeGrainId),
        'GET',
        undefined,
        undefined,
        controller.signal,
      )
      .then((items) => {
        if (!controller.signal.aborted) setAttributes(items)
      })
      .catch((error) => {
        if (!controller.signal.aborted) setAttributeError(error.message)
      })
    return () => controller.abort()
  }, [base, d.measureType, d.nativeGrainId])
  useEffect(() => {
    if (!attributes.length || initial.definition.measureType !== 'calculated') return
    const original = namedFormula(
      initial.name,
      formatFormula(
        initial.definition.formula.expression,
        data.measures,
        dimensionMembers.levels.find((level) => level.objectId === initial.definition.nativeGrainId)
          ?.definition.grain.columns,
        undefined,
        dimensionMembers.levels.find((l) => l.objectId === initial.definition.nativeGrainId),
      ),
    )
    setText((current) =>
      current === original
        ? namedFormula(
            initial.name,
            formatFormula(
              initial.definition.measureType === 'calculated'
                ? initial.definition.formula.expression
                : { type: 'literal', value: 0 },
              data.measures,
              dimensionMembers.levels.find((l) => l.objectId === initial.definition.nativeGrainId)
                ?.definition.grain.columns,
              attributes,
              dimensionMembers.levels.find((l) => l.objectId === initial.definition.nativeGrainId),
            ),
          )
        : current,
    )
  }, [attributes])
  const update = (patch: Partial<typeof d>) =>
    set({ ...value, definition: { ...d, ...patch } as Measure['definition'] })
  const tx =
    d.measureType === 'referenced'
      ? data.transactions.find((t) => t.objectId === d.transactionId)
      : undefined
  const source = data.sources.find((s) => s.objectId === tx?.definition.sourceId)
  const transformedTransaction =
    !!tx?.definition.pivot?.enabled || !!tx?.definition.calendarResolution
  const schemaKey =
    base && tx ? base + '/transactions/' + encodeURIComponent(tx.objectId) + '/schema' : ''
  const [transactionSchema, setTransactionSchema] = useState<{
    key: string
    columns: SourceColumn[]
    valueColumnIds?: string[]
  } | null>(null)
  const [schemaError, setSchemaError] = useState('')
  useEffect(() => {
    setSchemaError('')
    if (!schemaKey || !transformedTransaction) return
    const controller = new AbortController()
    void metadataApi
      .request<{ columns: SourceColumn[]; valueColumnIds?: string[] }>(
        schemaKey,
        'GET',
        undefined,
        undefined,
        controller.signal,
      )
      .then((result) => {
        if (!controller.signal.aborted) setTransactionSchema({ key: schemaKey, ...result })
      })
      .catch((e) => {
        if (!controller.signal.aborted) setSchemaError(e.message)
      })
    return () => controller.abort()
  }, [schemaKey, transformedTransaction, tx?.version])
  const effectiveColumns = transformedTransaction
    ? transactionSchema?.key === schemaKey
      ? transactionSchema.columns
      : []
    : (source?.definition.columns ?? [])
  const valueColumns =
    tx?.definition.mappingMode === 'resolve_multi_grain'
      ? effectiveColumns
          .filter(
            (c) =>
              tx.definition.resolution?.values.some((v) => v.sourceColumnId === c.columnId) ||
              !!tx.definition.resolution?.passthroughColumnIds.includes(c.columnId),
          )
          .map((c) => ({
            ...c,
            physicalType: tx.definition.resolution?.values.some(
              (value) => value.sourceColumnId === c.columnId,
            )
              ? 'Float64'
              : c.physicalType,
          }))
      : effectiveColumns
  const savedAggregation = d.aggregation ?? defaultAggregation
  const valueColumn =
    d.measureType === 'referenced'
      ? valueColumns.find((c) => c.columnId === d.valueColumnId)
      : undefined
  const sourceResultType =
    d.measureType === 'referenced' && valueColumn
      ? typedResultType(
          valueColumn.physicalType,
          valueColumn.nullable ||
            d.missingTransactionValue === 'null' ||
            savedAggregation.allNullResult === 'null',
        )
      : null
  const formulaRequest: FormulaRequest | null =
    d.measureType === 'calculated'
      ? {
          objectId: value.objectId,
          name: value.name,
          displayText: text,
          requireAssignment: true,
          languageVersion: 'planning-v1',
          nativeGrainId: d.nativeGrainId,
          calculationType: d.calculationType,
          temporal: d.temporal,
        }
      : null
  const validation = useFormulaValidation(base, formulaRequest)
  const formulaInputs = new Set<string>()
  function collectInputs(node: import('../types').Expression | undefined) {
    if (!node) return
    if (node.type === 'measureRef') formulaInputs.add(node.measureId)
    else if (node.type === 'binary') {
      collectInputs(node.left)
      collectInputs(node.right)
    } else if (node.type === 'call' || node.type === 'count') node.arguments.forEach(collectInputs)
  }
  collectInputs(validation?.expression)
  const counted =
    d.measureType === 'calculated' &&
    (validation?.expression
      ? validation.containsCounts
      : /\bCOUNT(?:_IF|_DISTINCT|_ROWS)?\s*\(/i.test(text))
  const temporal =
    d.measureType === 'calculated' &&
    (validation?.expression
      ? !!validation.containsTemporal
      : /\b(?:ROLLING|CUMULATIVE|LAG|LEAD)\s*\(/i.test(text))
  const syntaxKey = JSON.stringify([text, d.nativeGrainId])
  const [conversionSyntax, setConversionSyntax] = useState({ key: '', active: false })
  useEffect(() => {
    if (validation?.expression)
      setConversionSyntax({ key: syntaxKey, active: !!validation.containsConversionFactors })
  }, [validation, syntaxKey])
  // Changing calculation type starts another validation request. Retain the
  // resolved function features for the same text/grain while that request runs.
  const conversionFormula =
    validation?.containsConversionFactors ??
    (conversionSyntax.key === syntaxKey && conversionSyntax.active)
  useEffect(() => {
    if (d.measureType !== 'calculated') return
    if ((temporal || conversionFormula) && d.calculationType !== 'CalculateFirst') {
      update({
        calculationType: 'CalculateFirst',
        aggregation: d.aggregation ?? defaultAggregation,
        allocation: d.allocation ?? { mode: 'weighted_by_self' },
        temporal: temporal ? (d.temporal ?? null) : null,
      })
    } else if (!temporal && d.temporal) update({ temporal: null })
  }, [
    temporal,
    conversionFormula,
    d.measureType,
    d.measureType === 'calculated' ? d.calculationType : null,
  ])
  useEffect(() => {
    if (
      d.measureType === 'calculated' &&
      !temporal &&
      !conversionFormula &&
      validation?.containsCounts &&
      d.calculationType !== 'AggregateFirst'
    ) {
      update({ calculationType: 'AggregateFirst', aggregation: null, allocation: null })
    }
  }, [
    validation,
    temporal,
    conversionFormula,
    d.measureType,
    d.measureType === 'calculated' ? d.calculationType : null,
  ])
  let resultKind = sourceResultType?.type ?? validation?.resultType?.type ?? d.resultType.type
  if (numericType(resultKind)) resultKind = 'number'
  const numeric = numericType(resultKind)
  const nonTimeOptions = aggregationOptions(resultKind)
  const timeOptions = aggregationOptions(resultKind, true)
  const aggregation = aggregationForType(savedAggregation, resultKind)
  const missingValueGroupId = useId()
  const typeGroupId = useId()
  const calculationTypeGroupId = useId()
  const changeMeasureType = (type: 'referenced' | 'calculated') => {
    const common = {
      nativeGrainId: '',
      resultType: { type: 'number' as const, nullable: true },
      editable: false,
    }
    const definition: RefDefinition | CalcDefinition =
      type === 'referenced'
        ? {
            ...common,
            measureType: 'referenced',
            transactionId: '',
            valueColumnId: '',
            aggregation: defaultAggregation,
            missingTransactionValue: 'null',
            sourceNullPolicy: 'preserve',
            allocation: { mode: 'weighted_by_self' },
          }
        : {
            ...common,
            measureType: 'calculated',
            nativeGrainId: baseLevelId ?? dimensionMembers.levels[0]?.objectId ?? '',
            calculationType: 'AggregateFirst',
            formula: { displayText: '', expression: { type: 'literal', value: 0 } },
          }
    set({ ...value, definition })
    setError('')
  }
  const calculationTypeControl =
    d.measureType === 'calculated' ? (
      <fieldset className="measure-type-control" disabled={busy || validatingSave}>
        <legend>
          Calculation type <FieldHelp label="Calculation type" />
        </legend>
        <div className="measure-type-switch">
          {(
            [
              ['AggregateFirst', 'Aggregate first'],
              ['CalculateFirst', 'Calculate first'],
            ] as const
          ).map(([type, label]) => (
            <label key={type} className="measure-type-option">
              <input
                type="radio"
                name={calculationTypeGroupId}
                value={type}
                checked={d.calculationType === type}
                disabled={
                  (counted && type === 'CalculateFirst') ||
                  ((temporal || conversionFormula) && type === 'AggregateFirst')
                }
                onChange={() =>
                  update({
                    calculationType: type,
                    aggregation:
                      type === 'CalculateFirst'
                        ? aggregationForType(defaultAggregation, resultKind)
                        : null,
                    allocation:
                      type === 'CalculateFirst' && numeric ? { mode: 'weighted_by_self' } : null,
                  })
                }
              />
              <span>{label}</span>
            </label>
          ))}
        </div>
      </fieldset>
    ) : null
  const nativeDimensionIds = new Set(
    data.transactions.map((transaction) => transaction.definition.dimensionId),
  )
  const outputGrainItems = dimensionMembers.levels
    .filter((level) => level.owner.kind === 'transaction' || nativeDimensionIds.has(level.objectId))
    .map((level) => ({
      value: dimensionMembers.selection(level.objectId, level.owner),
      label: level.name,
    }))
  const outputLevelControl =
    d.measureType === 'calculated' ? (
      <div className="measure-output-level">
        <Select
          label="Output grain"
          value={dimensionMembers.selection(d.nativeGrainId, d.outputGrain)}
          items={outputGrainItems}
          onChange={async (id) => {
            try {
              const level = await dimensionMembers.resolve(id)
              update({ nativeGrainId: level.objectId, outputGrain: level.owner, temporal: null })
            } catch (error) {
              setError(error instanceof Error ? error.message : 'Could not select Dimension.')
            }
          }}
        />
      </div>
    ) : null
  const calculationSettings =
    d.measureType === 'calculated' ? (
      <div className="meta-grid">
        {calculationTypeControl}
        {outputLevelControl}
      </div>
    ) : null
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault()
        if (validatingSave || busy) return
        setError('')
        setValidatingSave(true)
        try {
          const checked =
            formulaRequest && base ? await validateFormula(base, formulaRequest) : null
          if (
            d.measureType === 'calculated' &&
            (!checked?.valid || !checked.expression || !checked.name || !checked.expressionText)
          ) {
            throw new Error(
              checked?.diagnostics.map((item) => item.message).join(' ') ||
                'Formula validation is unavailable.',
            )
          }
          const submittedKind = checked?.resultType?.type ?? resultKind
          const submittedNumeric = numericType(submittedKind)
          const submittedAggregation = aggregationForType(savedAggregation, submittedKind)
          const input =
            d.measureType === 'calculated'
              ? {
                  ...value,
                  name: checked!.name!,
                  displayName: checked!.name!,
                  formulaDefinition: text,
                  definition: {
                    ...d,
                    resultType:
                      numeric && d.resultType.type === 'decimal'
                        ? d.resultType
                        : {
                            type: checked?.resultType?.type ?? resultKind,
                            nullable: d.resultType.nullable,
                          },
                    ...(d.calculationType === 'CalculateFirst'
                      ? {
                          aggregation: submittedAggregation,
                          allocation: submittedNumeric ? d.allocation : null,
                        }
                      : {}),
                    formula: {
                      displayText: checked!.expressionText!,
                      languageVersion: 'planning-v1' as const,
                      astVersion: 2 as const,
                      expression: checked!.expression!,
                    },
                  },
                }
              : {
                  ...value,
                  definition: {
                    ...d,
                    resultType: sourceResultType ?? { type: 'number' as const, nullable: true },
                    aggregation: d.isConversionFactor
                      ? {
                          nonTime: 'single_value' as const,
                          time: 'single_value' as const,
                          nullInputPolicy: 'ignore' as const,
                          allNullResult: 'null' as const,
                        }
                      : aggregation,
                    allocation: numeric ? d.allocation : null,
                    editable: numeric && d.editable,
                    missingTransactionValue: numeric
                      ? d.missingTransactionValue
                      : ('null' as const),
                  },
                }
          await onSave({
            ...input,
            business: {
              ...input.business,
              unit: !submittedNumeric
                ? null
                : input.definition.measureType === 'calculated'
                  ? (checked?.unit ??
                    formulaUnit(input.definition.formula.expression, data.measures) ??
                    value.business.unit)
                  : (valueColumn?.unit ?? value.business.unit),
              aliases: value.business.aliases,
            },
          })
        } catch (error) {
          setError(error instanceof Error ? error.message : 'Invalid formula.')
        } finally {
          setValidatingSave(false)
        }
      }}
    >
      {d.measureType === 'referenced' ? (
        <IdentityFields value={value} editing={editing} onChange={(v) => set({ ...value, ...v })} />
      ) : !quick ? (
        <Text
          label="Description"
          value={value.description}
          required={false}
          onChange={(description) => set({ ...value, description })}
        />
      ) : null}
      {!quick && (
        <div className="measure-definition-controls">
          <fieldset className="measure-type-control" disabled={busy}>
            <legend>
              Measure type <FieldHelp label="Measure type" />
            </legend>
            <div className="measure-type-switch">
              {(
                [
                  ['referenced', 'Reference'],
                  ['calculated', 'Calculated'],
                ] as const
              ).map(([type, label]) => (
                <label key={type} className="measure-type-option">
                  <input
                    type="radio"
                    name={typeGroupId}
                    value={type}
                    checked={d.measureType === type}
                    onChange={() => changeMeasureType(type)}
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </fieldset>
          {calculationTypeControl}
          {d.measureType === 'calculated' && outputLevelControl}
        </div>
      )}
      {d.measureType === 'referenced' && (
        <>
          {schemaError && (
            <p className="meta-error" role="alert">
              {schemaError}
            </p>
          )}
          <div className="meta-grid">
            <Picker
              label="Transaction"
              value={d.transactionId}
              items={data.transactions.map((t) => ({
                value: t.objectId,
                label: t.name,
                detail:
                  data.dimensions.find((level) => level.objectId === t.definition.dimensionId)
                    ?.name ?? 'Uses its own row identifiers',
              }))}
              onChange={(transactionId) => {
                const transaction = data.transactions.find((t) => t.objectId === transactionId)!
                update({
                  transactionId,
                  nativeGrainId:
                    transaction.definition.dimensionId ?? transaction.effectiveGrainId ?? '',
                  valueColumnId: '',
                })
              }}
            />
            <Picker
              label={guided ? 'Value field' : 'Value column'}
              {...(guided ? { optionsLayout: 'grid' as const } : {})}
              value={d.valueColumnId}
              items={valueColumns
                .filter((c) => !!typedResultType(c.physicalType))
                .map((c) => ({
                  value: c.columnId,
                  label: c.name,
                  detail: numericType(typedResultType(c.physicalType)?.type ?? '')
                    ? 'Numeric field'
                    : `${typedResultType(c.physicalType)?.type ?? 'Value'} field`,
                }))}
              onChange={(valueColumnId) => {
                const name =
                  guided && !editing && !value.name.trim()
                    ? (valueColumns.find((c) => c.columnId === valueColumnId)?.name ?? value.name)
                    : value.name
                set({ ...value, name, displayName: name, definition: { ...d, valueColumnId } })
              }}
            />
          </div>
        </>
      )}
      {d.measureType === 'referenced' ? (
        <div className="measure-entry-policies">
          {numeric && !d.isConversionFactor && (
            <div className={'measure-editability' + (d.editable ? ' is-editable' : '')}>
              <label className="measure-editability-control">
                <input
                  type="checkbox"
                  aria-label="Editable measure"
                  checked={d.editable}
                  onChange={(event) => update({ editable: event.target.checked })}
                />
                <span>
                  <strong>Editable measure</strong>
                  <small>
                    {d.editable
                      ? 'Editing enabled in Decision View'
                      : 'Allow changes in Decision View'}
                  </small>
                </span>
              </label>
              <FieldHelp label="Editable measure" />
            </div>
          )}
          <fieldset className="measure-missing-policy" aria-label="Missing transaction value">
            <legend>
              Missing transaction value <FieldHelp label="Missing transaction value" />
            </legend>
            <div className="measure-missing-options">
              {(numeric ? (['null', 'zero'] as const) : (['null'] as const)).map((policy) => (
                <label
                  key={policy}
                  className={d.missingTransactionValue === policy ? 'is-selected' : ''}
                >
                  <input
                    type="radio"
                    name={missingValueGroupId}
                    value={policy}
                    checked={d.missingTransactionValue === policy}
                    onChange={() => update({ missingTransactionValue: policy })}
                  />
                  {policy === 'null' ? 'Keep blank' : 'Use zero'}
                </label>
              ))}
            </div>
          </fieldset>
        </div>
      ) : (
        <>
          {counted && (
            <p className="meta-hint">
              Counts evaluate inputs at Output DimensionMembers and recompute when viewed at a
              coarser grain. They count planning intersections, not raw transaction records.
            </p>
          )}
          <p className="meta-hint">
            Name your measure in the formula, e.g. Absolute Error = ABS([Forecast] - [Sales]).
          </p>
          <FormulaBuilder
            value={text}
            onChange={setText}
            measures={data.measures.filter((measure) => measure.objectId !== value.objectId)}
            measureAvailability={measureAvailability}
            measureError={measureError}
            attributes={attributes}
            functions={functions}
            data={data}
            validation={validation}
            attributeError={attributeError}
            functionError={functionError}
            levelSelected={!!d.nativeGrainId}
            compact={quick}
            disabled={busy || validatingSave}
          />
          {temporal && (
            <TemporalSettings
              base={base}
              dimension={data.dimensions.find(
                (dimension) => dimension.objectId === d.nativeGrainId,
              )}
              value={d.temporal}
              resolution={validation?.temporalResolution}
              level={dimensionMembers.levels.find((level) => level.objectId === d.nativeGrainId)}
              onChange={(context) => update({ temporal: context })}
            />
          )}
          {base && d.nativeGrainId && (
            <>
              <button
                type="button"
                className="secondary-button compatibility-open"
                aria-expanded={showCompatibility}
                onClick={() => setShowCompatibility(!showCompatibility)}
              >
                {showCompatibility ? 'Hide compatibility' : 'Explore measure compatibility'}
              </button>
              {showCompatibility && (
                <CompatibilityGraphPanel
                  base={base}
                  dimensionId={d.nativeGrainId}
                  measureIds={[...formulaInputs].slice(0, 12)}
                />
              )}
            </>
          )}
          {quick && (
            <button
              type="button"
              className="secondary-button quick-measure-advanced"
              aria-expanded={advanced}
              onClick={() => setAdvanced(!advanced)}
            >
              {advanced ? 'Hide advanced settings' : 'Advanced settings'}
            </button>
          )}
          {quick && showSettings && calculationSettings}
          {showSettings && (
            <p className="meta-hint">
              {d.calculationType === 'AggregateFirst'
                ? 'Inputs are aligned and aggregated before the formula is evaluated.'
                : 'The formula is evaluated at its native grain before its result is aggregated.'}
            </p>
          )}
        </>
      )}
      <details
        className={'editor-policy-settings' + (quick ? ' quick-policy-settings' : '')}
        open={!guided || quick || undefined}
        onInvalidCapture={(event) => {
          event.currentTarget.open = true
        }}
      >
        <summary>
          <span>Totals, editing & additional rules</span>
          <small>
            {d.measureType === 'calculated' && d.calculationType === 'AggregateFirst'
              ? 'Input totals, then formula'
              : `${aggregation.nonTime.replaceAll('_', ' ')} across items · ${aggregation.time.replaceAll('_', ' ')} over time`}
          </small>
        </summary>
        {d.measureType === 'referenced' && numeric && (
          <ConversionSettings
            value={d}
            measures={data.measures}
            ownerId={value.objectId}
            onChange={update}
          />
        )}
        {!numeric && (
          <p className="meta-hint" role="status">
            Result:{' '}
            {resultKind === 'date' ? 'Date' : resultKind === 'boolean' ? 'Boolean' : 'String'} ·
            Read only. Values are available at native and supported coarser grains; no finer-level
            distribution.
          </p>
        )}
        {showSettings && d.measureType === 'calculated' && (
          <>
            <Check
              label="Nullable result"
              value={d.resultType.nullable}
              onChange={(nullable) => update({ resultType: { ...d.resultType, nullable } })}
            />
          </>
        )}
        {showSettings &&
          ((d.measureType === 'referenced' && !d.isConversionFactor) ||
            (d.measureType === 'calculated' && d.calculationType === 'CalculateFirst')) && (
            <>
              <h3>Aggregation policies</h3>
              <div className="meta-grid">
                <Select
                  label={numeric ? 'Non-time aggregation' : 'Aggregation'}
                  disabled={resultKind === 'string'}
                  value={aggregation.nonTime}
                  items={nonTimeOptions}
                  onChange={(v) =>
                    update({
                      aggregation: {
                        ...aggregation,
                        nonTime: v as Aggregation['nonTime'],
                        ...(!numeric ? { time: v as Aggregation['time'] } : {}),
                      },
                    })
                  }
                />
                {numeric && (
                  <Select
                    label="Time aggregation"
                    value={aggregation.time}
                    items={timeOptions}
                    onChange={(v) =>
                      update({ aggregation: { ...aggregation, time: v as Aggregation['time'] } })
                    }
                  />
                )}
                {numeric && (
                  <Select
                    label="Aggregation order"
                    value={aggregation.order ?? 'nonTimeThenTime'}
                    items={[
                      { value: 'nonTimeThenTime', label: 'Non-time, then Time' },
                      { value: 'timeThenNonTime', label: 'Time, then non-time' },
                    ]}
                    onChange={(order) =>
                      update({
                        aggregation: { ...aggregation, order: order as Aggregation['order'] },
                      })
                    }
                  />
                )}
                <Select
                  label="Null input policy"
                  value={aggregation.nullInputPolicy}
                  items={['ignore', 'propagate']}
                  onChange={(v) =>
                    update({
                      aggregation: { ...aggregation, nullInputPolicy: v as 'ignore' | 'propagate' },
                    })
                  }
                />
                <Select
                  label="All-null result"
                  value={aggregation.allNullResult}
                  items={numeric ? ['null', 'zero'] : ['null']}
                  onChange={(v) =>
                    update({ aggregation: { ...aggregation, allNullResult: v as 'null' | 'zero' } })
                  }
                />
              </div>
            </>
          )}
        {showSettings &&
          numeric &&
          ((d.measureType === 'referenced' && !d.isConversionFactor) ||
            (d.measureType === 'calculated' &&
              d.calculationType === 'CalculateFirst' &&
              !(baseLevelId && d.nativeGrainId === baseLevelId))) && (
            <>
              <h3>Dis-Aggregation policies</h3>
              <p className="meta-hint">
                Used for user edits. Materialisation splits SUM axes equally and repeats other axes.
              </p>
              <div className="meta-grid">
                <Select
                  label="Dis-aggregation policy"
                  value={d.allocation?.mode ?? 'none'}
                  items={[
                    { value: 'none', label: 'None — repeat value' },
                    { value: 'equal', label: 'Equal' },
                    { value: 'weighted', label: 'Weighted' },
                    { value: 'weighted_by_self', label: 'Weighted by self' },
                  ]}
                  onChange={(v) =>
                    update({
                      allocation: {
                        mode: v as 'none' | 'equal' | 'weighted' | 'weighted_by_self',
                        ...(v === 'weighted' ? { basisMeasureId: '' } : {}),
                      },
                    })
                  }
                />
                {d.allocation?.mode === 'weighted' && (
                  <Select
                    label="Dis-aggregation basis measure"
                    value={d.allocation.basisMeasureId ?? ''}
                    items={options(data.measures.filter((m) => m.objectId !== value.objectId))}
                    onChange={(basisMeasureId) =>
                      update({ allocation: { mode: 'weighted', basisMeasureId } })
                    }
                  />
                )}
              </div>

              {d.allocation?.mode === 'weighted_by_self' && (
                <p className="meta-hint">
                  Uses this measure’s populated values at the edit write level (Base when reachable,
                  otherwise its output level) as proportional weights.
                </p>
              )}
            </>
          )}
        {showSettings && numeric && !counted && (
          <MeasureBaseVisibility
            definition={d}
            levels={dimensionMembers.levels}
            base={base}
            baseLevelId={baseLevelId}
          />
        )}
      </details>
      {error && (
        <p className="meta-error" role="alert">
          {error}
        </p>
      )}
      <Actions busy={busy || validatingSave} onCancel={onCancel} />
    </form>
  )
}
