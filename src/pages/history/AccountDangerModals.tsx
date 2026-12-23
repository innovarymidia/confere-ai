import { Trash2, X } from "lucide-react";
import { Dialog } from "../../components/ui/dialog";

interface AccountDangerModalsProps {
  isCancelModalOpen: boolean;
  cancelLoading: boolean;
  cancelError: string | null;
  proExpiresAtFormatted: string | null;
  onCloseCancel: () => void;
  onConfirmCancel: () => void;
  isDeleteModalOpen: boolean;
  deleteLoading: boolean;
  deleteError: string | null;
  onCloseDelete: () => void;
  onConfirmDelete: () => void;
}

export function AccountDangerModals({
  isCancelModalOpen,
  cancelLoading,
  cancelError,
  proExpiresAtFormatted,
  onCloseCancel,
  onConfirmCancel,
  isDeleteModalOpen,
  deleteLoading,
  deleteError,
  onCloseDelete,
  onConfirmDelete,
}: AccountDangerModalsProps) {
  return (
    <>
      {/* Modal de Cancelamento de Assinatura (1 Clique) */}
      <Dialog
        isOpen={isCancelModalOpen}
        onClose={() => !cancelLoading && onCloseCancel()}
        labelledBy="cancel-subscription-modal-title"
        overlayClassName="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
        className="bg-[#ffffff] border border-[#b9bbc6] rounded-[12px] max-w-md w-full p-6 shadow-2xl relative space-y-4"
      >
        <div className="flex items-center justify-between pb-3 border-b border-[#b9bbc6]">
          <h3 id="cancel-subscription-modal-title" className="text-base font-semibold text-[#000000]">
            Cancelar Assinatura
          </h3>
          <button
            type="button"
            onClick={() => !cancelLoading && onCloseCancel()}
            className="p-1.5 rounded-[6px] hover:bg-[#f3f3f7] text-[#60646c] hover:text-[#000000] transition cursor-pointer"
            disabled={cancelLoading}
            aria-label="Fechar modal de cancelamento"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-3 text-xs text-[#60646c] leading-relaxed">
          <p>
            Sua assinatura será cancelada imediatamente no Asaas e nenhuma nova cobrança será gerada.
          </p>
          {proExpiresAtFormatted && (
            <p>
              Você continuará com acesso liberado até o fim do período já pago (
              <strong className="text-[#000000]">{proExpiresAtFormatted}</strong>).
            </p>
          )}
          {cancelError && (
            <div role="alert" className="p-3 rounded-[8px] bg-red-50 border border-red-200 text-red-700 font-medium">
              {cancelError}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#b9bbc6]">
          <button
            type="button"
            onClick={onCloseCancel}
            disabled={cancelLoading}
            className="px-4 py-2 rounded-[8px] border border-[#b9bbc6] bg-[#ffffff] hover:bg-[#f3f3f7] text-xs font-semibold text-[#000000] transition cursor-pointer"
          >
            Manter Assinatura
          </button>
          <button
            type="button"
            onClick={onConfirmCancel}
            disabled={cancelLoading}
            className="px-4 py-2 rounded-[8px] bg-red-600 hover:bg-red-700 text-xs font-semibold text-white transition cursor-pointer disabled:opacity-50"
          >
            {cancelLoading ? "Cancelando..." : "Confirmar Cancelamento"}
          </button>
        </div>
      </Dialog>

      {/* Modal de Confirmação de Exclusão (LGPD Art. 18, VI) */}
      <Dialog
        isOpen={isDeleteModalOpen}
        onClose={() => !deleteLoading && onCloseDelete()}
        labelledBy="delete-account-modal-title"
        overlayClassName="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
        className="bg-[#ffffff] border border-[#b9bbc6] rounded-[12px] max-w-md w-full p-6 shadow-2xl relative space-y-4"
      >
        <div className="flex items-center justify-between pb-3 border-b border-[#b9bbc6]">
          <div className="flex items-center gap-2 text-red-600">
            <Trash2 className="w-5 h-5 shrink-0" />
            <h3 id="delete-account-modal-title" className="text-base font-semibold text-[#000000]">
              Excluir conta e dados pessoais
            </h3>
          </div>
          <button
            type="button"
            onClick={() => !deleteLoading && onCloseDelete()}
            className="p-1.5 rounded-[6px] hover:bg-[#f3f3f7] text-[#60646c] hover:text-[#000000] transition cursor-pointer"
            disabled={deleteLoading}
            aria-label="Fechar modal de exclusão"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-3 text-xs text-[#60646c] leading-relaxed">
          <p>
            Em conformidade com o <strong className="text-[#000000]">Art. 18, VI da LGPD</strong>, você tem o direito de solicitar a eliminação definitiva de todos os dados tratados com o seu consentimento.
          </p>
          <div className="p-3 rounded-[8px] bg-red-50 border border-red-200 text-red-700">
            <strong>Atenção:</strong> Esta ação é irreversível. Todas as suas conferências registradas, relatórios de divergência e vínculo de usuário serão permanentemente eliminados (qualquer assinatura ativa no Asaas também será cancelada automaticamente).
          </div>
          {deleteError && (
            <div role="alert" className="p-3 rounded-[8px] bg-red-50 border border-red-300 text-red-700 font-medium">
              {deleteError}
            </div>
          )}
          <p>Deseja realmente prosseguir com a exclusão definitiva?</p>
        </div>

        <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#b9bbc6]">
          <button
            type="button"
            onClick={onCloseDelete}
            disabled={deleteLoading}
            className="px-4 py-2 rounded-[8px] border border-[#b9bbc6] bg-[#ffffff] hover:bg-[#f3f3f7] text-xs font-semibold text-[#000000] transition cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={onConfirmDelete}
            disabled={deleteLoading}
            className="px-4 py-2 rounded-[8px] bg-red-600 hover:bg-red-700 text-xs font-semibold text-white transition cursor-pointer flex items-center gap-2 disabled:opacity-50"
          >
            {deleteLoading ? (
              <>
                <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                <span>Excluindo...</span>
              </>
            ) : (
              <>
                <Trash2 className="w-3.5 h-3.5" />
                <span>Confirmar Exclusão</span>
              </>
            )}
          </button>
        </div>
      </Dialog>
    </>
  );
}
