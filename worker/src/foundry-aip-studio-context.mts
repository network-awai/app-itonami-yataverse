// Thin Worker adapter delegating AIP Studio context helpers to src/osdk/aip-agents-runtime.mts.
export {
  isStudioRecord,
  studioConfigError,
  studioContexts,
  studioParameterDefinitions,
  studioParameterInputs,
  type ContextFunction,
  type FunctionContext,
  type StudioContextConfig,
  type StudioContexts,
  type StudioInputs,
  type StudioParameter,
} from '../../src/osdk/aip-agents-runtime.mts';
