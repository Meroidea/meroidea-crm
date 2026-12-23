'use client';

import { Pencil } from 'lucide-react';
import { useState, type ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/notice';
import type { DepartmentRow, EmployeeDetail } from '@/modules/hiring/types';

import { ProfileForm } from './profile-tools';

/** Reads as a page until someone chooses to change it, so nothing is altered by accident. */
export function PersonalDetails({
  children,
  ...form
}: {
  children: ReactNode;
  employee: EmployeeDetail;
  departments: DepartmentRow[];
  today: string;
  minimumUserAge: number;
}) {
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Personal details</h2>
        {!editing && (
          <Button
            variant="outline"
            onClick={() => {
              setSaved(false);
              setEditing(true);
            }}
          >
            <Pencil aria-hidden /> Edit details
          </Button>
        )}
      </div>
      {saved && (
        <Notice tone="success" role="status" onDismiss={() => setSaved(false)}>
          Details saved.
        </Notice>
      )}
      {editing ? (
        <ProfileForm
          {...form}
          onCancel={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            setSaved(true);
          }}
        />
      ) : (
        children
      )}
    </div>
  );
}
