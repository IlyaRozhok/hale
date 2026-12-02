import { Glass } from "../Glass";
import { RetryBlock } from "../LoadRetry";

/**
 * What «Сегодня» shows when there is no data at all and the request failed: the words and «Повторить».
 *
 * Contract: `onRetry` asks for the data again; the screen swaps this card for the skeleton or the sections itself.
 */
export function LoadError({ onRetry }: { onRetry: () => void }) {
  return (
    <Glass>
      <RetryBlock main text="Не получилось загрузить данные. Проверьте связь и попробуйте ещё раз." onRetry={onRetry} />
    </Glass>
  );
}
