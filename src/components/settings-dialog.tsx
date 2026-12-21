"use client";

import { ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import type { Preferences } from "@/lib/preferences";

interface SettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  preferences: Preferences;
  onPreferencesChange: (preferences: Preferences) => void;
  allowedHosts?: readonly string[];
}

interface SettingRowProps {
  id: string;
  title: string;
  description: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}

function SettingRow({ id, title, description, checked, onCheckedChange }: SettingRowProps) {
  return (
    <div className="flex items-start justify-between gap-4 py-3.5">
      <div className="min-w-0">
        <label htmlFor={id} className="cursor-pointer text-sm font-semibold tracking-[-0.01em] text-foreground">
          {title}
        </label>
        <p id={`${id}-description`} className="mt-1 text-[12.5px] leading-relaxed text-muted-foreground">
          {description}
        </p>
      </div>
      <Switch
        id={id}
        checked={checked}
        onCheckedChange={onCheckedChange}
        aria-describedby={`${id}-description`}
        className="mt-0.5 shrink-0"
      />
    </div>
  );
}

export function SettingsDialog({ open, onOpenChange, preferences, onPreferencesChange, allowedHosts }: SettingsDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <p className="font-mono text-[10px] font-medium uppercase tracking-[0.2em] text-primary">Preferences</p>
          <DialogTitle>Settings</DialogTitle>
          <DialogDescription>Small controls for how YouTube Lite behaves on this device.</DialogDescription>
        </DialogHeader>

        <div className="divide-y divide-border border-y border-border">
          <SettingRow
            id="pref-data-saver"
            title="Data saver for adaptive streams"
            description="Caps automatic HLS quality to the size of the player, so slower tablets and connections download less."
            checked={preferences.dataSaver}
            onCheckedChange={(checked) => onPreferencesChange({ ...preferences, dataSaver: checked })}
          />
          <SettingRow
            id="pref-remember-link"
            title="Remember my last link"
            description="Keeps the last link you played in this browser's local storage and puts it back in the field next time. Off by default."
            checked={preferences.rememberLink}
            onCheckedChange={(checked) => onPreferencesChange({ ...preferences, rememberLink: checked })}
          />
        </div>

        {allowedHosts && (
          <section
            aria-labelledby="allowed-hosts-heading"
            className="rounded-xl border border-border bg-background/50 p-4"
          >
            <div className="flex items-center justify-between gap-3">
            <h3 id="allowed-hosts-heading" className="font-mono text-[10px] font-medium uppercase tracking-[0.18em] text-muted-foreground">
              Enabled media hosts
            </h3>
            <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
              {allowedHosts.length} {allowedHosts.length === 1 ? "host" : "hosts"}
            </span>
          </div>

          {allowedHosts.length > 0 ? (
            <ul className="mt-3 flex flex-wrap gap-1.5">
              {allowedHosts.map((host) => (
                <li
                  key={host}
                  className="max-w-full truncate rounded-md border border-border bg-white/[0.03] px-2 py-1 font-mono text-[11px] text-muted-foreground"
                >
                  {host}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
              No hosts are enabled. Set <code className="font-mono text-foreground/85">MEDIA_ALLOWED_HOSTS</code> on the
              server and reload.
            </p>
          )}

          <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
            Direct media links are accepted only from these hosts; uploads do not need an entry. YouTube links never
            play here &mdash; they return public metadata through an official API. The list is controlled by the site
            operator.
          </p>
        </section>
        )}

        <div className="flex items-center justify-between gap-3">
          <p className="inline-flex items-center gap-1.5 text-[11px] leading-snug text-muted-foreground">
            <ShieldCheck className="size-3.5 shrink-0 text-primary/80" aria-hidden="true" />
            Preferences stay in this browser.
          </p>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} className="h-10 shrink-0 px-4">
            Done
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
