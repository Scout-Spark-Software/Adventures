import { error, redirect } from "@sveltejs/kit";
import type { PageServerLoad, Actions } from "./$types";
import { db } from "$lib/db";
import { campingSites, addresses } from "$lib/db/schemas";
import { eq } from "drizzle-orm";
import { requireAuth } from "$lib/auth/middleware";
import { canOpenListingEdit } from "$lib/server/listing-visibility";

export const load: PageServerLoad = async (event) => {
  const user = requireAuth(event);

  const campingSite = await db.query.campingSites.findFirst({
    where: eq(campingSites.slug, event.params.id),
  });

  if (!campingSite || !canOpenListingEdit(campingSite, user)) {
    throw error(404, "Camping site not found");
  }

  // Fetch address if addressId exists
  let address = null;
  if (campingSite.addressId) {
    address = await db.query.addresses.findFirst({
      where: eq(addresses.id, campingSite.addressId),
    });
  }

  const councilsRes = await event.fetch("/api/councils");
  const councils = councilsRes.ok ? await councilsRes.json() : [];

  // Other members can open this form, so leave out the submitter's account ID.
  const { createdBy: _createdBy, ...listing } = campingSite;

  return {
    campingSite: listing,
    address,
    councils,
    userRole: user.role,
  };
};

export const actions: Actions = {
  delete: async (event) => {
    const user = requireAuth(event);

    if (user.role !== "admin") {
      return { success: false, error: "Not authorized" };
    }

    const response = await event.fetch(`/api/camping-sites/${event.params.id}`, {
      method: "DELETE",
    });

    if (!response.ok) {
      return { success: false, error: "Failed to delete camping site" };
    }

    throw redirect(303, "/camping");
  },

  updateField: async (event) => {
    const user = requireAuth(event);
    const formData = await event.request.formData();

    const fieldName = formData.get("fieldName") as string;
    const newValue = formData.get("newValue") as string;
    const reason = formData.get("reason") as string;

    const isAdmin = user.role === "admin";

    // Handle location updates
    if (fieldName === "location") {
      const addressData = formData.get("address") as string;
      const city = formData.get("city") as string;
      const state = formData.get("state") as string;
      const country = formData.get("country") as string;
      const postalCode = formData.get("postal_code") as string;
      const latitudeStr = formData.get("latitude") as string;
      const longitudeStr = formData.get("longitude") as string;

      if (!city || !state) {
        return { success: false, error: "City and state are required" };
      }

      const campingSite = await db.query.campingSites.findFirst({
        where: eq(campingSites.slug, event.params.id),
      });

      if (!campingSite) {
        return { success: false, error: "Camping site not found" };
      }

      if (isAdmin) {
        // Admin updates address directly
        const addressId = campingSite.addressId;

        if (addressId) {
          // Update existing address
          await db
            .update(addresses)
            .set({
              address: addressData,
              city,
              state,
              country,
              postalCode,
              latitude: latitudeStr ? parseFloat(latitudeStr) : null,
              longitude: longitudeStr ? parseFloat(longitudeStr) : null,
            })
            .where(eq(addresses.id, addressId));
        } else {
          // Create new address
          const [newAddress] = await db
            .insert(addresses)
            .values({
              address: addressData,
              city,
              state,
              country,
              postalCode,
              latitude: latitudeStr ? parseFloat(latitudeStr) : null,
              longitude: longitudeStr ? parseFloat(longitudeStr) : null,
            })
            .returning();

          // Link to camping site
          await db
            .update(campingSites)
            .set({ addressId: newAddress.id })
            .where(eq(campingSites.id, campingSite.id));
        }

        // A new version makes any open moderation review of this listing reload.
        await db
          .update(campingSites)
          .set({ updatedAt: new Date() })
          .where(eq(campingSites.id, campingSite.id));

        return { success: true, message: "Location updated successfully!" };
      } else {
        // Regular user submits alteration for location
        const locationData = JSON.stringify({
          address: addressData,
          city,
          state,
          country,
          postalCode,
          latitude: latitudeStr ? parseFloat(latitudeStr) : null,
          longitude: longitudeStr ? parseFloat(longitudeStr) : null,
        });

        const oldAddress = campingSite.addressId
          ? await db.query.addresses.findFirst({
              where: eq(addresses.id, campingSite.addressId),
            })
          : null;

        const response = await event.fetch("/api/alterations", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            campingSiteId: campingSite.id,
            fieldName: "location",
            oldValue: oldAddress
              ? JSON.stringify({
                  address: oldAddress.address,
                  city: oldAddress.city,
                  state: oldAddress.state,
                  country: oldAddress.country,
                  postalCode: oldAddress.postalCode,
                  latitude: oldAddress.latitude,
                  longitude: oldAddress.longitude,
                })
              : "",
            newValue: locationData,
            reason,
          }),
        });

        if (!response.ok) {
          return { success: false, error: "Failed to submit alteration" };
        }

        return {
          success: true,
          message: "Location edit suggestion submitted for review!",
        };
      }
    }

    // Handle regular field updates
    if (!fieldName || !newValue) {
      return { success: false, error: "Field name and new value are required" };
    }

    if (isAdmin) {
      // Admin can edit directly
      const response = await event.fetch(`/api/camping-sites/${event.params.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          [fieldName]: newValue,
        }),
      });

      if (!response.ok) {
        return { success: false, error: "Failed to update camping site" };
      }

      return { success: true, message: "Camping site updated successfully!" };
    } else {
      // Regular user submits alteration
      const campingSite = await db.query.campingSites.findFirst({
        where: eq(campingSites.slug, event.params.id),
      });

      if (!campingSite) {
        return { success: false, error: "Camping site not found" };
      }

      const response = await event.fetch("/api/alterations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          campingSiteId: campingSite.id,
          fieldName,
          oldValue: String((campingSite as any)[fieldName] || ""),
          newValue,
          reason,
        }),
      });

      if (!response.ok) {
        return { success: false, error: "Failed to submit alteration" };
      }

      return {
        success: true,
        message: "Edit suggestion submitted for review!",
      };
    }
  },
};
