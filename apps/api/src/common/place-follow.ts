/**
 * 28/11 #48: mekân takibi (place_follows) ile üyelik (place_members) ayrı tablolarda tutulur. Üyelik
 * yasaklanınca veya davet reddedilince takip satırı silinmediği için kullanıcı mekânı takip etmediği hâlde
 * "Takibi bırak" görüyordu. Takip ancak üyelik bu "dışlanmış" durumlardan birinde değilse geçerlidir.
 */
export type ViewerPlaceMembership = { status: string; checkInDecisionAt?: Date | string | null } | null | undefined;

/** Üyelik takibi sona erdiren bir durumda mı? (yasaklı veya daveti reddetmiş; kapıda geri çevrilmek takibi bitirmez). */
export function membershipEndsFollow(membership: ViewerPlaceMembership) {
  if (!membership) return false;
  if (membership.status === "banned") return true;
  return membership.status === "declined" && !membership.checkInDecisionAt;
}

/** İzleyici mekânı gerçekten takip ediyor mu? */
export function isActivePlaceFollow(hasFollowRow: boolean, membership: ViewerPlaceMembership) {
  return hasFollowRow && !membershipEndsFollow(membership);
}

type FollowTx = {
  placeFollow: { deleteMany(args: { where: { placeId: string; userId: string } }): Promise<{ count: number }> };
  place: { updateMany(args: { where: { id: string; followerCount: { gt: number } }; data: { followerCount: { decrement: number } } }): Promise<unknown> };
};

/** Üyelik sona erince (yasak / daveti reddetme) takip satırını siler ve takipçi sayısını düşürür. */
export async function dropPlaceFollow(tx: FollowTx, placeId: string, userId: string) {
  const removed = await tx.placeFollow.deleteMany({ where: { placeId, userId } });
  if (removed.count > 0) await tx.place.updateMany({ where: { id: placeId, followerCount: { gt: 0 } }, data: { followerCount: { decrement: removed.count } } });
  return removed.count;
}
