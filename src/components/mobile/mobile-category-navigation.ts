const openEvent = "oweg:open-mobile-categories";
let pending = false;

export function requestMobileCategories() {
  pending = true;
  window.dispatchEvent(new Event(openEvent));
}

export function subscribeToMobileCategories(open: () => void) {
  function receive() {
    if (!pending) return;
    pending = false;
    open();
  }

  window.addEventListener(openEvent, receive);
  receive();
  return () => window.removeEventListener(openEvent, receive);
}
