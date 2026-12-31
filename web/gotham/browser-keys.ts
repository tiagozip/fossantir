export const composingKey = (event: { nativeEvent: KeyboardEvent }) => event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;
