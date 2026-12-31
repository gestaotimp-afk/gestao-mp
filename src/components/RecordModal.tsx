import { useEffect, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import type { ModuleDefinition, RecordFieldKey } from '../data/modulesConfig';
import type { TiRecord, TiRecordInput } from '../services/tiRecordsService';

interface RecordModalProps {
  isOpen: boolean;
  moduleDef: ModuleDefinition;
  editingRecord: TiRecord | null;
  prefillDraft?: Partial<TiRecordInput> | null;
  nextSortOrder: number;
  onClose: () => void;
  onSave: (input: TiRecordInput, recordId?: string) => Promise<void>;
}

export function RecordModal({
  isOpen,
  moduleDef,
  editingRecord,
  prefillDraft,
  nextSortOrder,
  onClose,
  onSave,
}: RecordModalProps) {
  const [fields, setFields] = useState<Record<RecordFieldKey, string>>({
    c1: '',
    c2: '',
    c3: '',
    c4: '',
    c5: '',
    c6: '',
    c7: '',
    c8: '',
  });
  const [status, setStatus] = useState<'normal' | 'alerta' | 'desativado'>('normal');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    if (editingRecord) {
      setFields({
        c1: editingRecord.c1 || '',
        c2: editingRecord.c2 || '',
        c3: editingRecord.c3 || '',
        c4: editingRecord.c4 || '',
        c5: editingRecord.c5 || '',
        c6: editingRecord.c6 || '',
        c7: editingRecord.c7 || '',
        c8: editingRecord.c8 || '',
      });
      setStatus(editingRecord.status || 'normal');
      setNotes(editingRecord.notes || '');
    } else {
      setFields({
        c1: prefillDraft?.c1 || '',
        c2: prefillDraft?.c2 || '',
        c3: prefillDraft?.c3 || '',
        c4: prefillDraft?.c4 || '',
        c5: prefillDraft?.c5 || '',
        c6: prefillDraft?.c6 || '',
        c7: prefillDraft?.c7 || '',
        c8: prefillDraft?.c8 || '',
      });
      setStatus(prefillDraft?.status || 'normal');
      setNotes(prefillDraft?.notes || '');
    }
    setFormError('');
  }, [isOpen, editingRecord, prefillDraft]);

  if (!isOpen) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!fields.c1.trim()) {
      setFormError(`O campo "${moduleDef.columns[0].label}" é obrigatório.`);
      return;
    }

    setSaving(true);
    setFormError('');
    try {
      await onSave(
        {
          moduleId: editingRecord?.moduleId || prefillDraft?.moduleId || moduleDef.id,
          c1: fields.c1,
          c2: fields.c2,
          c3: fields.c3,
          c4: fields.c4,
          c5: fields.c5,
          c6: fields.c6,
          c7: fields.c7,
          c8: fields.c8,
          status,
          notes,
          sortOrder: editingRecord ? editingRecord.sortOrder : nextSortOrder,
        },
        editingRecord?.id
      );
      onClose();
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Erro ao salvar registro.'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/55 dark:bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-[#F9FAFC] border border-slate-200 dark:bg-[#111827] dark:border-slate-700 rounded-xl max-w-2xl w-full shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
        <div className="bg-[#F1F5F9] border-b border-slate-200 dark:bg-[#0B1120] dark:border-slate-800 px-5 py-4 flex items-center justify-between gap-4">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            {editingRecord ? 'Editar Registro' : 'Novo Registro'} — {moduleDef.title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white rounded cursor-pointer"
            aria-label="Fechar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="p-5 overflow-y-auto space-y-4">
          {formError && (
            <div className="bg-red-50 border border-red-200 text-red-700 dark:bg-red-950/60 dark:border-red-800 dark:text-red-200 px-3.5 py-2.5 text-xs font-medium rounded-lg">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {moduleDef.columns.map((col) => (
              <div key={col.key}>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  {col.label}
                  {col.required && <span className="text-red-500 dark:text-red-400 ml-0.5">*</span>}
                </label>
                <input
                  type="text"
                  maxLength={300}
                  value={fields[col.key]}
                  onChange={(e) =>
                    setFields((prev) => ({ ...prev, [col.key]: e.target.value }))
                  }
                  className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 dark:text-slate-100 dark:bg-[#090E1A] dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
                />
              </div>
            ))}

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Status do Registro
              </label>
              <select
                value={status}
                onChange={(e) =>
                  setStatus(e.target.value as 'normal' | 'alerta' | 'desativado')
                }
                className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 dark:text-slate-100 dark:bg-[#090E1A] dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
              >
                <option value="normal">Ativo</option>
                <option value="alerta">Alerta / Sem Acesso</option>
                <option value="desativado">Desativado</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              {moduleDef.notesLabel || 'Observações'}
            </label>
            <textarea
              rows={3}
              maxLength={1000}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 dark:text-slate-100 dark:bg-[#090E1A] dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
            />
          </div>

          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-700 bg-[#EAEFF5] hover:bg-[#DFE6EF] border border-slate-300 dark:text-slate-300 dark:bg-[#162032] dark:hover:bg-[#1E293B] dark:border-slate-700 rounded-lg transition-colors cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
            >
              {saving ? 'Salvando...' : 'Salvar Registro'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
