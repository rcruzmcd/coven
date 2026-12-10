"use client";

import { FormEvent, useState } from "react";
import { useActionWithRefresh } from "@/hooks/use-action-with-refresh";
import { createProductAction } from "./actions";
import {
  ProductFormFields,
  emptyProductForm,
  packProductFormData,
  type ProductFormState,
} from "./product-form-fields";
import {
  VariantFormFields,
  emptyVariantForm,
  packVariantFormData,
  type VariantFormState,
} from "./variant-form-fields";
import {
  DiscardChangesDialog,
  useUnsavedChangesGuard,
} from "@/components/portal/unsaved-changes-guard";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  PortalFormSurface,
  PortalFormSurfaceClose,
} from "@/components/portal/portal-form-surface";
import { FieldGroup, FieldSeparator } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toast";
import { RequiredFieldsNote } from "@/components/required-fields-note";

/**
 * Creates a product and its first variant in one submission.
 *
 * A product on its own has no price and no stock — it is not sellable and the
 * register has nothing to show — so asking for a variant here rather than
 * afterwards is what stops the catalog filling with half-made rows.
 */
export function NewProductDialog() {
  const [open, setOpen] = useState(false);
  const [product, setProduct] = useState<ProductFormState>(emptyProductForm);
  const [variant, setVariant] = useState<VariantFormState>(emptyVariantForm);
  const [error, setError] = useState<string | null>(null);
  const { isPending, run } = useActionWithRefresh();

  function updateProduct<K extends keyof ProductFormState>(
    key: K,
    value: ProductFormState[K],
  ) {
    setProduct((prev) => ({ ...prev, [key]: value }));
  }

  function updateVariant<K extends keyof VariantFormState>(
    key: K,
    value: VariantFormState[K],
  ) {
    setVariant((prev) => ({ ...prev, [key]: value }));
  }

  // Compared against fresh empty forms rather than tracked with a flag, so
  // typing and then clearing a field doesn't count as unsaved work.
  const productBaseline = emptyProductForm();
  const variantBaseline = emptyVariantForm();
  const dirty =
    (Object.keys(productBaseline) as (keyof ProductFormState)[]).some(
      (key) => product[key] !== productBaseline[key],
    ) ||
    (Object.keys(variantBaseline) as (keyof VariantFormState)[]).some(
      (key) => variant[key] !== variantBaseline[key],
    );
  const guard = useUnsavedChangesGuard(dirty);

  function resetForm() {
    setProduct(emptyProductForm());
    setVariant(emptyVariantForm());
    setError(null);
  }

  function handleOpenChange(nextOpen: boolean) {
    if (!guard.allowOpenChange(nextOpen)) return;
    setOpen(nextOpen);
    if (nextOpen) resetForm();
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    const formData = packProductFormData(product);
    packVariantFormData(variant, formData);
    run(() => createProductAction(formData), {
      onError: setError,
      onSuccess: () => {
        resetForm();
        setOpen(false);
        toast.success("Product created.");
      },
    });
  }

  return (
    <>
      <DiscardChangesDialog
        guard={guard}
        subject="this product"
        onDiscard={() => {
          resetForm();
          setOpen(false);
        }}
      />
      <PortalFormSurface
        pending={isPending}
        open={open}
        onOpenChange={handleOpenChange}
        trigger={
          <Button type="button" className="shrink-0 whitespace-nowrap">
            New Product
          </Button>
        }
        title="Add product"
        description="Merchandise sold at the register. Add its first variant here — you can add more sizes afterwards."
        onSubmit={handleSubmit}
        footer={
          <>
            <PortalFormSurfaceClose
              render={<Button type="button" variant="secondary" />}
            >
              Cancel
            </PortalFormSurfaceClose>
            <Button type="submit" disabled={isPending}>
              {isPending ? (
                <>
                  <Spinner /> Saving...
                </>
              ) : (
                "Add product"
              )}
            </Button>
          </>
        }
      >
        <FieldGroup>
          <RequiredFieldsNote />
          <ProductFormFields
            form={product}
            update={updateProduct}
            idPrefix="new-product"
          />

          <FieldSeparator>First variant</FieldSeparator>

          <VariantFormFields
            form={variant}
            update={updateVariant}
            idPrefix="new-product-variant"
            showSortOrder={false}
            showActive={false}
          />

          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
        </FieldGroup>
      </PortalFormSurface>
    </>
  );
}
