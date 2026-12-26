// What the hand's sheets are showing: which card's details, which card's play
// sheet and which card's discard confirmation are open. The Hand tab opens
// them and the overlays draw them, so a card can also be played from the
// forced discard on top of any tab. The runtime makes `state` reactive.
export interface HandUiState {
  /** The card whose details are open. */
  readonly detail?: string | undefined;
  /** The card being played. */
  readonly playing?: string | undefined;
  /** The card the hider is asked to confirm discarding. */
  readonly discarding?: string | undefined;
}

type Listener = () => void;

export class HandUi {
  #state: HandUiState = {};
  readonly #listeners = new Set<Listener>();

  get state(): HandUiState {
    return this.#state;
  }

  onChange(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  openDetails(cardId: string): void {
    this.#set({ ...this.#state, detail: cardId });
  }

  closeDetails(): void {
    this.#set({ ...this.#state, detail: undefined });
  }

  play(cardId: string): void {
    this.#set({ ...this.#state, playing: cardId });
  }

  closePlay(): void {
    this.#set({ ...this.#state, playing: undefined });
  }

  askDiscard(cardId: string): void {
    this.#set({ ...this.#state, discarding: cardId });
  }

  closeDiscard(): void {
    this.#set({ ...this.#state, discarding: undefined });
  }

  #set(next: HandUiState): void {
    this.#state = next;
    for (const listener of [...this.#listeners]) listener();
  }
}
