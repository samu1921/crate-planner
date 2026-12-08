import { inject, provide, type InjectionKey } from 'vue';

/** What a `UiField` tells the control inside it, so label, hint and error are wired for assistive technology. */
export interface FieldContext {
  id: string;
  describedBy: string | undefined;
  invalid: boolean;
  required: boolean;
}

const KEY: InjectionKey<() => FieldContext> = Symbol('ui-field');

export const provideField = (context: () => FieldContext) => provide(KEY, context);

/** The surrounding field's context, or undefined when the control stands alone. */
export const useField = (): (() => FieldContext) | undefined => inject(KEY, undefined);
