export const visibleSelection = <T extends { orderId: string }>(shipments: T[], selected?: string) => shipments.find((shipment) => shipment.orderId === selected);
